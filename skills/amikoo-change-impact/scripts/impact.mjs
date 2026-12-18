#!/usr/bin/env node
// Change impact: from a git change set to the Playwright tests that should run.
// Run from the project root (inside a git repository).
//
//   node impact.mjs                         this branch vs where it forked from the default branch,
//                                           plus uncommitted and untracked changes
//   node impact.mjs --base <ref>            vs the merge base with <ref> (a branch, tag or commit)
//   node impact.mjs --committed             leave out uncommitted and untracked changes
//   node impact.mjs --range <a..b|a...b>    exactly this git range
//   node impact.mjs --pr <number>           a pull request's diff, through the GitHub CLI (gh)
//   options: --out <dir>
//
// Read-only: it runs git (and gh for --pr) and reads files; it never checks out, fetches or
// edits anything. It classifies the changed files, pulls signals out of the changed lines
// (UI text, test ids, routes, API paths), follows the import graph to the pages and routes
// that use the changed code, and matches all of it against the Playwright tests and the page
// objects and fixtures they import. Global changes (dependencies, Playwright or build config,
// env, modules most of the app uses) mean the whole suite should run.
//
// Writes impact.json to .amikoo/impact/<stamp>/ and prints a summary as one JSON object,
// including the arguments to pass to the Playwright runner.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Write all of stdout synchronously before process.exit: a pipe write is asynchronous on macOS,
// so exiting right after process.stdout.write can cut the JSON off.
function writeStdout(text) {
  const buf = Buffer.from(text);
  for (let off = 0; off < buf.length; ) {
    try {
      off += fs.writeSync(1, buf, off);
    } catch (e) {
      if (e.code !== 'EAGAIN') throw e;
    }
  }
}

const argv = process.argv.slice(2);
const opt = (f) => {
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null;
};
const has = (f) => argv.includes(f);
const cwd = process.cwd();
const toPosix = (p) => p.split(path.sep).join('/');
const rel = (p) => toPosix(path.relative(cwd, p)) || '.';

function out(obj, code = 0) {
  writeStdout(JSON.stringify(obj, null, 2) + '\n');
  process.exit(code);
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  if (r.error) return { ok: false, stdout: '', stderr: r.error.message };
  return { ok: r.status === 0, stdout: r.stdout ?? '', stderr: (r.stderr ?? '').trim() };
}
const git = (...args) => run('git', args);

// ─── 1. The change set ──────────────────────────────────────────────────────

const top = git('rev-parse', '--show-toplevel');
if (!top.ok) out({ ok: false, error: 'Not a git repository. Run from the project root of a git checkout.' }, 2);
const repoRoot = top.stdout.trim();
const headSha = git('rev-parse', 'HEAD').stdout.trim();
const branch = git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
const warnings = [];

function defaultBranch() {
  const sym = git('symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD');
  if (sym.ok && sym.stdout.trim()) return sym.stdout.trim();
  for (const b of ['main', 'master', 'origin/main', 'origin/master', 'develop']) if (git('rev-parse', '--verify', '--quiet', b).ok) return b;
  return null;
}

let diffText = '';
let untracked = [];
const changeSet = { branch, head: headSha.slice(0, 12) };

if (opt('--pr')) {
  const pr = opt('--pr');
  const view = run('gh', ['pr', 'view', pr, '--json', 'number,title,baseRefName,headRefName,headRefOid,url']);
  if (!view.ok) out({ ok: false, error: /ENOENT/.test(view.stderr) ? 'The GitHub CLI (gh) is not installed. Use --base or --range with a local branch instead.' : `gh could not read pull request ${pr}: ${view.stderr || 'is gh logged in (gh auth status)?'}` }, 2);
  const info = JSON.parse(view.stdout);
  const d = run('gh', ['pr', 'diff', pr]);
  if (!d.ok) out({ ok: false, error: `gh pr diff ${pr} failed: ${d.stderr}` }, 2);
  diffText = d.stdout;
  Object.assign(changeSet, { mode: 'pr', pr: info.number, title: info.title, url: info.url, base: info.baseRefName, prHead: info.headRefName });
  if (info.headRefOid !== headSha) {
    warnings.push(`The working tree is not at the PR's head commit (${info.headRefOid.slice(0, 12)}); the diff is the PR's, but imports and tests are read from the working tree. Check out the PR (gh pr checkout ${info.number}) for exact results.`);
  }
} else if (opt('--range')) {
  const range = opt('--range');
  const d = git('diff', '--no-color', '--no-ext-diff', '-M', '--unified=0', range);
  if (!d.ok) out({ ok: false, error: `git diff ${range} failed: ${d.stderr}` }, 2);
  diffText = d.stdout;
  Object.assign(changeSet, { mode: 'range', range });
  if (!/\.\.\.?HEAD$|\.\.\.?$/.test(range)) warnings.push('The range does not end at HEAD: imports and tests are read from the working tree, which may differ from the range end.');
} else {
  const baseRef = opt('--base') ?? defaultBranch();
  if (!baseRef) out({ ok: false, error: 'Could not find the default branch. Pass --base <ref>.' }, 2);
  const mb = git('merge-base', 'HEAD', baseRef);
  if (!mb.ok) out({ ok: false, error: `No merge base between HEAD and ${baseRef}: ${mb.stderr}` }, 2);
  const mergeBase = mb.stdout.trim();
  const committed = has('--committed');
  const d = committed
    ? git('diff', '--no-color', '--no-ext-diff', '-M', '--unified=0', mergeBase, 'HEAD')
    : git('diff', '--no-color', '--no-ext-diff', '-M', '--unified=0', mergeBase);
  if (!d.ok) out({ ok: false, error: `git diff failed: ${d.stderr}` }, 2);
  diffText = d.stdout;
  if (!committed) {
    untracked = git('ls-files', '--others', '--exclude-standard', '--full-name').stdout.split('\n').filter(Boolean);
  }
  const commits = git('rev-list', '--count', `${mergeBase}..HEAD`).stdout.trim();
  Object.assign(changeSet, { mode: committed ? 'branch (committed only)' : 'branch + uncommitted', base: baseRef, mergeBase: mergeBase.slice(0, 12), commits: Number(commits) || 0, untracked: untracked.length });
}

// ─── 2. Parse the diff ──────────────────────────────────────────────────────

function parseDiff(text) {
  const files = [];
  let f = null;
  let oldLine = 0;
  let newLine = 0;
  let hunk = -1;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = line.match(/^diff --git a\/(.+) b\/(.+)$/);
      f = { oldPath: m?.[1], path: m?.[2], status: 'modified', removed: [], added: [], hunks: 0, binary: false };
      files.push(f);
      hunk = -1;
      continue;
    }
    if (!f) continue;
    if (line.startsWith('new file mode')) f.status = 'added';
    else if (line.startsWith('deleted file mode')) f.status = 'deleted';
    else if (line.startsWith('rename from ')) (f.oldPath = line.slice(12)), (f.status = 'renamed');
    else if (line.startsWith('rename to ')) f.path = line.slice(10);
    else if (line.startsWith('Binary files')) f.binary = true;
    else if (line.startsWith('--- ') || line.startsWith('+++ ')) continue;
    else if (line.startsWith('@@')) {
      const m = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) (oldLine = Number(m[1])), (newLine = Number(m[2])), (hunk = f.hunks++);
    } else if (hunk >= 0 && line.startsWith('-')) f.removed.push({ line: oldLine++, text: line.slice(1), hunk, newAt: newLine });
    else if (hunk >= 0 && line.startsWith('+')) f.added.push({ line: newLine++, text: line.slice(1), hunk });
    else if (hunk >= 0 && line.startsWith(' ')) oldLine++, newLine++;
  }
  return files;
}

const changed = parseDiff(diffText);
for (const u of untracked) {
  const abs = path.join(repoRoot, u);
  let text = '';
  try {
    if (fs.statSync(abs).size < 1024 * 1024) text = fs.readFileSync(abs, 'utf8');
  } catch {
    continue;
  }
  changed.push({ oldPath: u, path: u, status: 'added', untracked: true, removed: [], added: text.split('\n').map((t, i) => ({ line: i + 1, text: t, hunk: 0 })), hunks: 1, binary: text.includes('\u0000') });
}
if (!changed.length) {
  out({ ok: true, changeSet, empty: true, message: 'No changes in this change set. On the default branch, pass --base <ref> (for example HEAD~1) or --range.', warnings });
}
// Paths from the diff are relative to the repo root; work with absolute paths.
for (const c of changed) {
  c.abs = path.join(repoRoot, c.path);
  c.oldAbs = path.join(repoRoot, c.oldPath ?? c.path);
}

// ─── 3. The project: files, imports, Playwright tests ───────────────────────

const SKIP_DIRS = new Set(['node_modules', '.git', '.amikoo', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.svelte-kit', '.output', '.turbo', '.cache', 'playwright-report', 'test-results', 'vendor', 'storybook-static']);
const SOURCE_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro'];
const STYLE_EXT = ['.css', '.scss', '.sass', '.less'];
const isSource = (f) => SOURCE_EXT.includes(path.extname(f)) && !f.endsWith('.d.ts');
const isStyle = (f) => STYLE_EXT.includes(path.extname(f));

function walk(dir, found = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(full, found);
    } else if (e.isFile() && (isSource(full) || isStyle(full) || /\.json$/.test(full))) found.push(full);
  }
  return found;
}

const projectFiles = walk(cwd);
const texts = new Map();
const textOf = (f) => {
  if (!texts.has(f)) {
    let t = '';
    try {
      if (fs.statSync(f).size < 2 * 1024 * 1024) t = fs.readFileSync(f, 'utf8');
    } catch {
      /* deleted or unreadable */
    }
    texts.set(f, t);
  }
  return texts.get(f);
};

// tsconfig/jsconfig "paths" aliases, so "@/components/X" resolves.
function readJsonLoose(p) {
  try {
    const t = fs.readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|[^:"'])\/\/.*$/gm, '$1').replace(/,(\s*[}\]])/g, '$1');
    return JSON.parse(t);
  } catch {
    return null;
  }
}
const aliases = [];
for (const name of ['tsconfig.json', 'jsconfig.json', 'tsconfig.base.json', 'tsconfig.app.json']) {
  const j = readJsonLoose(path.join(cwd, name));
  const co = j?.compilerOptions;
  if (!co?.paths) continue;
  const baseUrl = path.resolve(cwd, co.baseUrl ?? '.');
  for (const [pattern, targets] of Object.entries(co.paths)) {
    aliases.push({ prefix: pattern.replace(/\*$/, ''), wildcard: pattern.endsWith('*'), targets: targets.map((t) => path.resolve(baseUrl, t.replace(/\*$/, ''))) });
  }
}

const RESOLVE_EXT = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro', '.json', '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.vue'];
function resolveFrom(base) {
  for (const e of RESOLVE_EXT) {
    const c = base + e;
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  if (/\.js$/.test(base) && fs.existsSync(base.replace(/\.js$/, '.ts'))) return base.replace(/\.js$/, '.ts');
  return null;
}
function resolveImport(from, spec) {
  if (spec.startsWith('.')) return resolveFrom(path.resolve(path.dirname(from), spec));
  for (const a of aliases) {
    if (a.wildcard ? spec.startsWith(a.prefix) : spec === a.prefix) {
      for (const t of a.targets) {
        const hit = resolveFrom(a.wildcard ? path.join(t, spec.slice(a.prefix.length)) : t);
        if (hit) return hit;
      }
    }
  }
  return null;
}
const IMPORT_RE = /(?:import\s[^'"`;]*?from\s*|import\s*\(\s*|require\s*\(\s*|import\s+|export\s[^'"`;]*?from\s*)['"`]([^'"`]+)['"`]/g;
const importsMemo = new Map();
function importsOf(f) {
  if (!importsMemo.has(f)) {
    const res = [];
    if (isSource(f)) for (const m of textOf(f).matchAll(IMPORT_RE)) {
      // Type-only imports have no runtime effect: a type change doesn't change the importer.
      if (/^(?:import|export)\s+type\s/.test(m[0])) continue;
      const r = resolveImport(f, m[1]);
      if (r && !r.includes(`${path.sep}node_modules${path.sep}`)) res.push(r);
    }
    importsMemo.set(f, res);
  }
  return importsMemo.get(f);
}
// Reverse graph: who imports whom.
const importers = new Map();
for (const f of projectFiles) for (const g of importsOf(f)) {
  if (!importers.has(g)) importers.set(g, new Set());
  importers.get(g).add(f);
}

// Playwright tests: files that import @playwright/test (directly or through a fixtures file)
// and declare tests. Their import closure is test support (page objects, fixtures, helpers).
const pwMemo = new Map();
function isPlaywright(f, seen = new Set()) {
  if (pwMemo.has(f)) return pwMemo.get(f);
  if (seen.has(f)) return false;
  seen.add(f);
  const r = /['"`]@playwright\/test['"`]/.test(textOf(f)) || importsOf(f).some((g) => isPlaywright(g, seen));
  pwMemo.set(f, r);
  return r;
}
const TEST_CALL_RE = /(?<![\w.$])test(?:\.(?:only|skip|fixme|fail|slow))?\s*\(\s*['"`]/;
const pwConfigs = projectFiles.filter((f) => /(^|[\\/])playwright[\w.-]*\.config\.(c|m)?[jt]s$/.test(f));
const testFiles = projectFiles.filter((f) => isSource(f) && !pwConfigs.includes(f) && TEST_CALL_RE.test(textOf(f)) && isPlaywright(f));
const testSet = new Set(testFiles);
const supportOf = new Map(); // support file -> test files that import it (transitively)
for (const t of testFiles) {
  const stack = [...importsOf(t)];
  const seen = new Set();
  while (stack.length) {
    const g = stack.pop();
    if (seen.has(g) || testSet.has(g)) continue;
    seen.add(g);
    if (!supportOf.has(g)) supportOf.set(g, new Set());
    supportOf.get(g).add(t);
    stack.push(...importsOf(g));
  }
}
// Which test files really use a support file: those importing it directly, or naming one of its
// exports (a class, or the camelCase fixture name a fixtures file registers it under). A fixtures
// file that imports every page object would otherwise make each one "used" by every test.
const usersMemo = new Map();
function testFilesUsing(support) {
  if (usersMemo.has(support)) return usersMemo.get(support);
  const all = [...(supportOf.get(support) ?? [])];
  const names = [...textOf(support).matchAll(/export\s+(?:default\s+)?(?:abstract\s+)?(?:class|function\*?|const|let|var)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
  const words = new Set(names.flatMap((n) => [n, n[0].toLowerCase() + n.slice(1)]));
  const res = names.length
    ? all.filter((t) => importsOf(t).includes(support) || [...words].some((w) => new RegExp(`(?<![\\w$])${w.replace(/\$/g, '\\$')}(?![\\w$])`).test(textOf(t))))
    : all;
  usersMemo.set(support, res);
  return res;
}

// ─── 3b. Code structure: declarations, class members, fixtures, tests ──────
// A code skeleton blanks comments and string contents (newlines kept), so bracket matching and
// pattern searches only see code. Regex literals aren't recognised.

function skeleton(text) {
  const s = text.split('');
  const n = s.length;
  let i = 0;
  const blank = (j) => {
    if (s[j] !== '\n') s[j] = ' ';
  };
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && text[i] !== '\n') blank(i++);
    } else if (c === '/' && d === '*') {
      blank(i++);
      blank(i++);
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) blank(i++);
      if (i < n) blank(i++), blank(i++);
    } else if (c === '"' || c === "'" || c === '`') {
      i++;
      while (i < n && text[i] !== c) {
        if (text[i] === '\\') blank(i++);
        if (c !== '`' && text[i] === '\n') break;
        blank(i++);
      }
      i++;
    } else i++;
  }
  return s.join('');
}
const skelMemo = new Map();
const skelOf = (f) => skelMemo.get(f) ?? skelMemo.set(f, skeleton(textOf(f))).get(f);
// Index just past the bracket that closes the one at openIdx.
function closeAt(skel, openIdx) {
  const open = skel[openIdx];
  const close = { '(': ')', '{': '}', '[': ']' }[open];
  let depth = 0;
  for (let i = openIdx; i < skel.length; i++) {
    if (skel[i] === open) depth++;
    else if (skel[i] === close && --depth === 0) return i + 1;
  }
  return skel.length;
}
const lineStarts = (t) => {
  const starts = [0];
  for (let i = 0; i < t.length; i++) if (t.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
};
const lineStartsMemo = new Map();
// Index of the first non-blank character of a line (statement and member ranges start there).
const indexOfLine = (f, line) => {
  const ls = lineStartsMemo.get(f) ?? lineStartsMemo.set(f, lineStarts(textOf(f))).get(f);
  let i = ls[Math.min(Math.max(line, 1), ls.length) - 1];
  const t = textOf(f);
  while (t[i] === ' ' || t[i] === '\t') i++;
  return i;
};
const lineOfIndex = (f, index) => {
  const ls = lineStartsMemo.get(f) ?? lineStartsMemo.set(f, lineStarts(textOf(f))).get(f);
  let lo = 0;
  let hi = ls.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ls[mid] <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
};
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (names) => new RegExp(`(?<![\\w$])(?:${[...names].map(escapeRe).join('|')})(?![\\w$])`);

// Statements of a block: each starts on a line whose first token sits at the block's own depth,
// and runs until the next one. Good enough for formatted code; continuation lines (".then",
// "}", operators) don't start a statement.
function statementsIn(skel, from, to) {
  const res = [];
  let depth = 0;
  let lineStart = true;
  for (let i = from; i < to; i++) {
    const ch = skel[i];
    if (ch === '\n') {
      lineStart = true;
      continue;
    }
    if (lineStart && ch !== ' ' && ch !== '\t' && ch !== '\r') {
      lineStart = false;
      if (depth === 0 && !/[})\].,?:+\-*/|&>=]/.test(ch)) res.push(i);
    }
    if (ch === '(' || ch === '{' || ch === '[') depth++;
    else if (ch === ')' || ch === '}' || ch === ']') depth--;
  }
  return res.map((start, k) => ({ start, end: k + 1 < res.length ? res[k + 1] : to }));
}

const DECL_RE = /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:(async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)|class\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)|(type|interface)\s+([A-Za-z_$][\w$]*)|enum\s+([A-Za-z_$][\w$]*))/;
// Top-level declarations: { name, kind (function|class|var|type|enum|other), start, end, exported }
const declsMemo = new Map();
function declarationsOf(f) {
  if (declsMemo.has(f)) return declsMemo.get(f);
  const t = textOf(f);
  const skel = skelOf(f);
  const decls = statementsIn(skel, 0, skel.length).map(({ start, end }) => {
    const head = t.slice(start, Math.min(end, start + 300));
    const m = head.match(DECL_RE);
    const kind = !m ? (/^import\s/.test(head) ? 'import' : 'other') : m[2] ? 'function' : m[3] ? 'class' : m[4] ? 'var' : m[5] ? 'type' : 'enum';
    const name = m ? m[2] ?? m[3] ?? m[4] ?? m[6] ?? m[7] : null;
    return { name, kind, start, end, exported: /^export\s/.test(head) };
  });
  declsMemo.set(f, decls);
  return decls;
}
const declAt = (f, index) => declarationsOf(f).find((d) => d.start <= index && index < d.end) ?? null;

// Class members: fields, getters, methods, and each `this.x = …` assignment in the constructor
// (page objects usually define their locators there).
const membersMemo = new Map();
function membersOf(f, cls) {
  const key = `${f}#${cls.start}`;
  if (membersMemo.has(key)) return membersMemo.get(key);
  const t = textOf(f);
  const skel = skelOf(f);
  const open = skel.indexOf('{', cls.start);
  const members = [];
  if (open >= 0 && open < cls.end) {
    const close = closeAt(skel, open) - 1;
    for (const { start, end } of statementsIn(skel, open + 1, close)) {
      const head = t.slice(start, Math.min(end, start + 200));
      const m = head.match(/^(?:(?:public|private|protected|readonly|static|override|declare|abstract|async|get|set)\s+)*\*?\s*(#?[A-Za-z_$][\w$]*)\s*([(:=;!?<])/);
      if (!m) continue;
      const name = m[1];
      if (name === 'constructor') {
        const body = skel.indexOf('{', skel.indexOf('(', start) >= 0 ? closeAt(skel, skel.indexOf('(', start)) : start);
        if (body < 0 || body >= end) continue;
        const bodyEnd = closeAt(skel, body) - 1;
        for (const st of statementsIn(skel, body + 1, bodyEnd)) {
          const a = t.slice(st.start, st.end).match(/^this\.(#?[A-Za-z_$][\w$]*)\s*=/);
          members.push({ name: a ? a[1] : null, start: st.start, end: st.end, constructor: true });
        }
        continue;
      }
      // A bare declaration (`readonly <member>: Locator;`) only types a field assigned elsewhere; a
      // change there still belongs to that member.
      members.push({ name, start, end });
    }
  }
  membersMemo.set(key, members);
  return members;
}

// Members reached from `names`: every member whose code uses this.<name>, repeated until stable.
function memberClosure(f, cls, names) {
  const members = membersOf(f, cls);
  const reached = new Set(names);
  let grew = true;
  while (grew) {
    grew = false;
    const re = new RegExp(`\\bthis\\s*\\.\\s*(?:${[...reached].map(escapeRe).join('|')})(?![\\w$])`);
    for (const m of members) {
      if (!m.name || reached.has(m.name)) continue;
      if (re.test(skelOf(f).slice(m.start, m.end))) (reached.add(m.name), (grew = true));
    }
  }
  return reached;
}

// Destructured names in the first parameter of the function that starts after `from`:
// `async ({ page, a: b }, info) =>` gives [{ key: 'page', local: 'page' }, { key: 'a', local: 'b' }].
function destructuredParams(skel, text, from, to) {
  const seg = skel.slice(from, Math.min(to, from + 400));
  const m = seg.match(/(?:async\s*)?(?:function\s*\w*\s*)?\(\s*\{/);
  if (!m) return [];
  const open = from + m.index + m[0].length - 1;
  const inner = text.slice(open + 1, closeAt(skel, open) - 1);
  return inner
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const kv = p.match(/^([A-Za-z_$][\w$]*)\s*(?::\s*([A-Za-z_$][\w$]*))?/);
      return kv ? { key: kv[1], local: kv[2] ?? kv[1] } : null;
    })
    .filter(Boolean);
}

// Fixtures registered with test.extend({ … }) in support files.
// name -> { file, start, end, classes:Set, deps:Set, auto }
const fixtures = new Map();
for (const f of supportOf.keys()) {
  if (!isSource(f)) continue;
  const t = textOf(f);
  const skel = skelOf(f);
  for (const m of skel.matchAll(/\.\s*extend\s*(?=[<(])/g)) {
    let i = m.index + m[0].length;
    if (skel[i] === '<') {
      // Skip the type argument: <{ <fixture>: <PageObject> } & …>
      let depth = 0;
      for (; i < skel.length; i++) {
        if (skel[i] === '<') depth++;
        else if (skel[i] === '>' && skel[i - 1] !== '=' && --depth === 0) break;
      }
      i++;
    }
    while (/\s/.test(skel[i] ?? '')) i++;
    if (skel[i] !== '(') continue;
    const objOpen = skel.indexOf('{', i);
    if (objOpen < 0) continue;
    const objClose = closeAt(skel, objOpen) - 1;
    for (const { start, end } of statementsIn(skel, objOpen + 1, objClose)) {
      const nm = t.slice(start, end).match(/^([A-Za-z_$][\w$]*)\s*:/);
      if (!nm) continue;
      const body = skel.slice(start, end);
      fixtures.set(nm[1], {
        name: nm[1],
        file: f,
        start,
        end,
        classes: new Set([...body.matchAll(/\bnew\s+([A-Za-z_$][\w$]*)\s*\(/g)].map((x) => x[1])),
        deps: new Set(destructuredParams(skel, t, start + nm[0].length, end).map((p) => p.key)),
        calls: body,
        auto: /\bauto\s*:\s*true\b/.test(body),
      });
    }
  }
}
// Fixtures that depend on a fixture in `names` (transitively), e.g. b: async ({ a }, use).
function fixtureDependents(names) {
  const res = new Set(names);
  let grew = true;
  while (grew) {
    grew = false;
    for (const fx of fixtures.values()) if (!res.has(fx.name) && [...fx.deps].some((d) => res.has(d))) (res.add(fx.name), (grew = true));
  }
  return res;
}

// Tests and hooks of a test file, with the fixtures each one destructures.
const HOOK_RE = /(?<![\w.$])test\s*\.\s*(beforeEach|beforeAll|afterEach|afterAll)\s*\(/g;
const DESCRIBE_RE = /(?<![\w.$])test\s*\.\s*describe(?:\.(?:only|skip|fixme|serial|parallel|configure))*\s*\(/g;
const testsMemo = new Map();
function testsIn(file) {
  if (testsMemo.has(file)) return testsMemo.get(file);
  const t = textOf(file);
  const skel = skelOf(file);
  const tests = [];
  for (const m of t.matchAll(/(?<![\w.$])test(?:\.(?:only|skip|fixme|fail|slow))?\s*\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g)) {
    if (skel[m.index] === ' ') continue; // inside a comment or string
    const open = t.indexOf('(', m.index);
    const end = closeAt(skel, open);
    tests.push({ title: m[2], start: m.index, end, line: lineOfIndex(file, m.index), params: destructuredParams(skel, t, m.index + m[0].length, end) });
  }
  testsMemo.set(file, tests);
  return tests;
}
const hooksMemo = new Map();
function hooksIn(file) {
  if (hooksMemo.has(file)) return hooksMemo.get(file);
  const t = textOf(file);
  const skel = skelOf(file);
  const describes = [...skel.matchAll(DESCRIBE_RE)].map((m) => {
    const open = m.index + m[0].length - 1;
    return { start: m.index, end: closeAt(skel, open) };
  });
  const hooks = [...skel.matchAll(HOOK_RE)].map((m) => {
    const open = m.index + m[0].length - 1;
    const end = closeAt(skel, open);
    const scope = describes.filter((d) => d.start < m.index && m.index < d.end).sort((a, b) => b.start - a.start)[0] ?? { start: 0, end: t.length };
    return { kind: m[1], start: m.index, end, line: lineOfIndex(file, m.index), scope, params: destructuredParams(skel, t, open + 1, end) };
  });
  hooksMemo.set(file, hooks);
  return hooks;
}
// The test that contains `index`, or the tests a hook at `index` runs for.
function testsAt(file, index) {
  const tests = testsIn(file);
  const own = tests.filter((x) => x.start <= index && index < x.end).pop();
  if (own) return [own];
  const hook = hooksIn(file).find((h) => h.start <= index && index < h.end);
  if (hook) return tests.filter((x) => x.start >= hook.scope.start && x.end <= hook.scope.end);
  return null; // outside any test: the whole file
}

// Which tests reach code at `index` of a support file (page object, fixture, helper).
// Returns { tests: [{ file, test }], via, resolved } where test null means the whole file.
// - a page-object member: tests that use a fixture creating the class (or construct it
//   themselves) and touch the member, or another member that uses it;
// - an exported helper: tests that call it, directly or through other support code;
// - a fixture: tests that destructure it (every test for an auto fixture);
// - anything else: the test files that use the file, as before.
const reachMemo = new Map();
function testsReaching(support, index, depth = 0) {
  const decl = declAt(support, index);
  const key = `${support}#${decl ? decl.start : 'none'}#${index}`;
  if (reachMemo.has(key)) return reachMemo.get(key);
  reachMemo.set(key, { tests: [], via: '', resolved: true }); // cycle guard
  const found = new Map(); // "file#line" -> { file, test }
  const add = (file, test) => found.set(`${file}#${test ? test.line : 'all'}`, { file, test });
  let via = '';
  let resolved = false;
  const users = [...(supportOf.get(support) ?? [])];

  // Tests (and hooks) in `files` whose code matches `re`, optionally only those that
  // destructure one of `fixtureNames` (then `re` is built from the local names).
  const scanTests = (files, match) => {
    for (const tf of files) {
      const t = textOf(tf);
      for (const test of testsIn(tf)) if (match(t.slice(test.start, test.end), test.params)) add(tf, test);
      for (const h of hooksIn(tf)) if (match(t.slice(h.start, h.end), h.params)) for (const x of testsIn(tf).filter((x) => x.start >= h.scope.start && x.end <= h.scope.end)) add(tf, x);
    }
  };

  const fixtureHere = [...fixtures.values()].find((fx) => fx.file === support && fx.start <= index && index < fx.end);
  if (fixtureHere) {
    resolved = true;
    via = `fixture ${fixtureHere.name}`;
    const names = fixtureDependents([fixtureHere.name]);
    if ([...names].some((n) => fixtures.get(n)?.auto)) users.forEach((tf) => testsIn(tf).forEach((x) => add(tf, x)));
    else scanTests(users, (_code, params) => params.some((p) => names.has(p.key)));
  } else if (decl?.kind === 'class' && decl.name) {
    const member = membersOf(support, decl).find((m) => m.start <= index && index < m.end);
    const names = member?.name ? memberClosure(support, decl, [member.name]) : null;
    via = names ? `${decl.name}.${member.name}` : decl.name;
    const direct = [...fixtures.values()].filter((fx) => fx.classes.has(decl.name)).map((fx) => fx.name);
    const dependents = [...fixtureDependents(direct)].filter((n) => !direct.includes(n));
    const memberRe = (receivers) => (names ? new RegExp(`${receivers}\\s*(?:\\?\\.|\\.)\\s*(?:${[...names].map(escapeRe).join('|')})(?![\\w$])`) : null);
    if (direct.length) {
      resolved = true;
      scanTests(users, (code, params) => {
        const mine = params.filter((p) => direct.includes(p.key)).map((p) => escapeRe(p.local));
        const theirs = params.filter((p) => dependents.includes(p.key));
        if (!mine.length && !theirs.length) return false;
        if (!names) return true;
        if (mine.length && memberRe(`(?<![\\w$])(?:${mine.join('|')})`).test(code)) return true;
        return theirs.length > 0 && memberRe('').test(code);
      });
    }
    // Specs and other support code that construct the class themselves (new <PageObject>(page)).
    const ctorRe = new RegExp(`\\bnew\\s+${escapeRe(decl.name)}\\s*\\(`);
    const constructing = users.filter((tf) => ctorRe.test(skelOf(tf)));
    if (constructing.length) {
      resolved = true;
      scanTests(constructing, (code) => (names ? memberRe('').test(code) : ctorRe.test(code)));
      // Constructed outside a test (in a describe or at the top): any test may use it.
      for (const tf of constructing) if (names && testsIn(tf).every((x) => !ctorRe.test(textOf(tf).slice(x.start, x.end)))) scanTests([tf], (code) => memberRe('').test(code));
    }
    // Other support code that wraps this class (a page object holding another page object).
    if (depth < 3) for (const other of supportOf.keys()) {
      if (other === support || !isSource(other) || !importsOf(other).includes(support)) continue;
      if (fixtures.size && [...fixtures.values()].some((fx) => fx.file === other)) continue; // fixtures handled above
      for (const d of declarationsOf(other)) {
        if (d.kind !== 'class' || !ctorRe.test(skelOf(other).slice(d.start, d.end))) continue;
        for (const m of membersOf(other, d)) {
          if (!names || memberRe('').test(skelOf(other).slice(m.start, m.end))) {
            const r = testsReaching(other, m.start, depth + 1);
            if (r.resolved) resolved = true;
            r.tests.forEach((x) => add(x.file, x.test));
          }
        }
      }
    }
  } else if (decl?.name && ['function', 'var'].includes(decl.kind)) {
    // A helper: tests that call or reference it, and support code that uses it.
    via = `${decl.name}()`;
    const re = wordRe([decl.name]);
    const callers = users.filter((tf) => re.test(skelOf(tf)));
    if (callers.length) (resolved = true), scanTests(callers, (code) => re.test(code));
    // Fixtures that call it (an auto fixture, or a fixture's setup).
    for (const fx of fixtures.values()) {
      if (fx.file !== support && !importsOf(fx.file).includes(support)) continue;
      if (fx.file === support && fx.start <= decl.start && decl.start < fx.end) continue;
      if (re.test(fx.calls)) {
        const r = testsReaching(fx.file, fx.start, depth + 1);
        if (r.resolved) resolved = true;
        r.tests.forEach((x) => add(x.file, x.test));
      }
    }
    // Same-file code that uses it (another helper, a page-object method).
    if (depth < 3) for (const d of declarationsOf(support)) {
      if (d === decl || !d.name || d.kind === 'import' || d.kind === 'type') continue;
      if (re.test(skelOf(support).slice(d.start, d.end))) {
        const r = testsReaching(support, d.start, depth + 1);
        if (r.resolved) resolved = true;
        r.tests.forEach((x) => add(x.file, x.test));
      }
    }
    // Other support files that import it.
    if (depth < 3) for (const other of supportOf.keys()) {
      if (other === support || !importsOf(other).includes(support) || !re.test(skelOf(other))) continue;
      for (const d of declarationsOf(other)) {
        if (!re.test(skelOf(other).slice(d.start, d.end)) || d.kind === 'import') continue;
        const inner = d.kind === 'class' ? membersOf(other, d).filter((m) => re.test(skelOf(other).slice(m.start, m.end))) : [d];
        for (const m of inner) {
          const r = testsReaching(other, m.start, depth + 1);
          if (r.resolved) resolved = true;
          r.tests.forEach((x) => add(x.file, x.test));
        }
      }
    }
  }

  let result;
  if (resolved) result = { tests: [...found.values()], via, resolved: true };
  else {
    // Couldn't tell which tests use this code: fall back to the files that use the file by name,
    // then to every test file that imports it. Never silently nothing.
    const byName = testFilesUsing(support);
    const files = byName.length ? byName : users;
    result = { tests: files.map((tf) => ({ file: tf, test: null })), via: via || '', resolved: false, lowConfidence: !byName.length };
  }
  reachMemo.set(key, result);
  return result;
}

// Global setup and teardown files named in the configs are test support too.
const globalSetup = new Set();
for (const c of pwConfigs) for (const m of textOf(c).matchAll(/global(?:Setup|Teardown)\s*:\s*(?:require\.resolve\(\s*)?['"`]([^'"`]+)['"`]/g)) {
  const r = resolveFrom(path.resolve(path.dirname(c), m[1]));
  if (r) globalSetup.add(r);
}

// ─── 4. Classify the changed files ──────────────────────────────────────────

const appFiles = projectFiles.filter((f) => (isSource(f) || isStyle(f)) && !testSet.has(f) && !supportOf.has(f) && !pwConfigs.includes(f) && !/\.(config|conf)\.(c|m)?[jt]s$/.test(f));
const LOCALE_RE = /(^|[\\/])(locales?|i18n|lang|translations?|messages)[\\/].*\.json$/;

function classify(c) {
  const p = toPosix(c.path);
  const base = path.basename(p);
  const abs = c.abs;
  if (c.binary) return 'asset';
  if (testSet.has(abs)) return 'test';
  if (pwConfigs.includes(abs) || globalSetup.has(abs)) return 'test-config';
  if (supportOf.has(abs)) return 'test-support';
  if (base === 'package.json') return c.added.concat(c.removed).some((l) => /"[@\w./-]+"\s*:\s*"[~^><=]*\s*[\dx*]/.test(l.text)) ? 'dependencies' : 'config';
  if (/^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|npm-shrinkwrap\.json)$/.test(base)) return 'dependencies';
  if (/^\.env/.test(base)) return 'env';
  if (/^(\.github|\.gitlab|\.circleci)\//.test(p) || /^(Jenkinsfile|\.gitlab-ci\.yml|azure-pipelines\.yml|bitbucket-pipelines\.yml)$/.test(base)) return 'ci';
  if (/^(tsconfig[\w.-]*|jsconfig)\.json$/.test(base) || /^(vite|vitest|next|nuxt|webpack|rollup|svelte|astro|remix|babel|postcss|tailwind|angular|vue|craco|rsbuild|turbo)\.config\.|^(babel\.config|\.babelrc|angular\.json|Dockerfile|docker-compose[\w.-]*\.ya?ml)$/.test(base)) return 'build-config';
  if (/(openapi|swagger)[\w.-]*\.(ya?ml|json)$|\.(graphql|gql|proto)$/.test(base)) return 'contract';
  if (/\.(feature)$/.test(base) || (/\.mdx?$/.test(base) && /(^|\/)(specs?|requirements|stories|features)\//.test(p))) return 'spec';
  if (/\.(mdx?|txt|rst|adoc)$/.test(base) || /^(LICENSE|CHANGELOG|README)/i.test(base)) return 'docs';
  if (LOCALE_RE.test(p)) return 'app-text';
  if (isStyle(p)) return 'app-style';
  if (isSource(p)) return /(^|\/)(__tests__|__mocks__)\/|\.(spec|test)\.(c|m)?[jt]sx?$|\.stories\.[jt]sx?$/.test(p) ? 'other-test' : 'app';
  if (/\.html?$/.test(base)) return 'app';
  return 'other';
}
for (const c of changed) c.kind = classify(c);

// ─── 5. Signals from the changed lines of app code ──────────────────────────

const strip = (s) => s.replace(/\s+/g, ' ').trim();
const looksLikeText = (s) => {
  const t = strip(s);
  if (t.length < 2 || t.length > 160 || !/[A-Za-z]/.test(t)) return false;
  if (/^(https?:|\/|\.{1,2}\/|@|#|[\w-]+\.(ts|tsx|js|jsx|css|svg|png|json)$)/.test(t)) return false; // paths, urls, imports
  if (/^[MmLlHhVvCcSsQqTtAaZz]\s*-?\d/.test(t) && /\d[\s,.-]+\d/.test(t)) return false; // SVG path data
  if (/\b(?:linear-gradient|radial-gradient|rgba?|hsla?|calc|var|url|translate[XYZ]?|rotate|scale)\(|#[0-9a-fA-F]{3,8}\b|\d(?:px|rem|em|vh|vw|ms)\b/.test(t)) return false; // CSS values
  if (/=>|[{};]|^\w+\(.*\)$/.test(t)) return false; // code
  if (/^[a-z0-9:_\-[\]/.!]+(\s+[a-z0-9:_\-[\]/.!]+)*$/.test(t) && !/\s/.test(t) && !/^[A-Z]/.test(t)) return false; // identifiers
  if (/^[a-z0-9:_\-[\]/.!]+(\s+[a-z0-9:_\-[\]/.!]+){1,}$/.test(t) && /-|:/.test(t)) return false; // class lists
  return /^[A-Z]/.test(t) || /\s/.test(t) || /[.!?…:]$/.test(t);
};

const UI_ATTR_RE = /\b(aria-label|aria-description|placeholder|title|alt|label|value|name)\s*=\s*\{?\s*(['"`])((?:\\.|(?!\2).)*)\2/g;
const TESTID_RE = /\bdata-(?:testid|test-id|test|cy|qa)\s*=\s*\{?\s*(['"`])((?:\\.|(?!\1).)*)\1/g;
const UI_KEY_RE = /\b(label|title|placeholder|message|text|error|description|heading|helperText|tooltip|confirmText|cancelText|okText|successMessage|errorMessage|emptyText|ariaLabel)\s*:\s*(['"`])((?:\\.|(?!\2).)*)\2/g;
const UI_CALL_RE = /\b(?:toast(?:\.\w+)?|alert|confirm|setError|showError|showMessage|notify|message\.\w+|enqueueSnackbar)\s*\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g;
const STRING_RE = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
const JSX_TEXT_RE = />\s*([^<>{}\n]*[A-Za-z][^<>{}\n]*?)\s*</g;

function textSignals(line, file) {
  const found = [];
  const ext = path.extname(file);
  if (LOCALE_RE.test(toPosix(file))) {
    const m = line.match(/^\s*"[^"]+"\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (m && /[A-Za-z]/.test(m[1])) found.push(m[1]);
    return found;
  }
  for (const m of line.matchAll(UI_ATTR_RE)) if (m[3] && !/^\{/.test(m[3]) && (m[1] !== 'name' && m[1] !== 'value' ? true : looksLikeText(m[3]))) found.push(m[3]);
  for (const m of line.matchAll(UI_KEY_RE)) found.push(m[3]);
  for (const m of line.matchAll(UI_CALL_RE)) found.push(m[2]);
  if (['.tsx', '.jsx', '.vue', '.svelte', '.astro', '.html'].includes(ext)) {
    for (const m of line.matchAll(JSX_TEXT_RE)) found.push(m[1]);
    const bare = line.trim();
    if (/^[A-Za-z][^<>{}();=]*$/.test(bare) && !/^(return|const|let|var|import|export|if|else|case|default|break|function|type|interface)\b/.test(bare) && /\s|[.!?:]$|^[A-Z]/.test(bare)) found.push(bare);
  }
  for (const m of line.matchAll(STRING_RE)) if (looksLikeText(m[2]) && !/className|class=|import |require\(/.test(line)) found.push(m[2]);
  return [...new Set(found.map(strip).filter((t) => t.length >= 2 && /[A-Za-z]/.test(t)))];
}
const testIdSignals = (line) => [...line.matchAll(TESTID_RE)].map((m) => m[2]).filter(Boolean);

// Route definitions and API paths in code.
const ROUTE_DEF_RES = [
  /\bpath\s*[:=]\s*\{?\s*['"`](\/[^'"`\s]*)['"`]/g,
  /\b(?:app|router|server|fastify|api|route|routes|r)\s*\.\s*(?:get|post|put|patch|delete|all|route|use)\s*\(\s*['"`](\/[^'"`\s]*)['"`]/g,
  /@(?:Get|Post|Put|Patch|Delete|All)\s*\(\s*['"`]([^'"`\s]*)['"`]/g,
];
const API_PATH_RE = /['"`]((?:https?:\/\/[^'"`/\s]+)?\/(?:api|v\d+|graphql|rest)\b[^'"`\s]*)['"`]/g;
function routeSignals(line) {
  const r = [];
  for (const re of ROUTE_DEF_RES) for (const m of line.matchAll(re)) r.push(m[1]);
  return r;
}
const apiSignals = (line) => [...line.matchAll(API_PATH_RE)].map((m) => m[1].replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0]);

// Routes from file-based routing, only for the frameworks the project uses: a plain React app
// can have a src/pages/ folder that isn't routing.
const projectDeps = (() => {
  const j = readJsonLoose(path.join(cwd, 'package.json')) ?? {};
  return new Set(Object.keys({ ...j.dependencies, ...j.devDependencies }));
})();
const uses = (...names) => names.some((n) => projectDeps.has(n) || [...projectDeps].some((d) => n.endsWith('/') && d.startsWith(n)));
const FW = { next: uses('next'), nuxt: uses('nuxt'), svelteKit: uses('@sveltejs/kit'), remix: uses('@remix-run/', '@react-router/dev'), astro: uses('astro') };
function fileRoute(file) {
  const p = toPosix(path.relative(cwd, file));
  let m;
  if (!Object.values(FW).some(Boolean)) return null;
  const clean = (s) => '/' + s.split('/').filter((x) => x && !/^\(.*\)$/.test(x) && x !== 'index').map((x) => x.replace(/^\[\.\.\.(\w+)\]$/, '*').replace(/^\[\[?(\w+)\]?\]$/, ':$1').replace(/^\$(\w+)$/, ':$1')).join('/');
  if (FW.next && (m = p.match(/(?:^|\/)app\/(.*?)\/?(?:page|route)\.(?:tsx|jsx|ts|js)$/))) return clean(m[1]);
  if ((FW.next || FW.nuxt || FW.astro) && (m = p.match(/(?:^|\/)pages\/(.*)\.(?:tsx|jsx|ts|js|vue|astro|md)$/)) && !/(^|\/)_/.test(m[1])) return clean(m[1]);
  if (FW.svelteKit && (m = p.match(/(?:^|\/)src\/routes\/(.*?)\/?\+(?:page|server)(?:\.server)?\.(?:svelte|ts|js)$/))) return clean(m[1]);
  if (FW.remix && (m = p.match(/(?:^|\/)app\/routes\/(.*)\.(?:tsx|jsx|ts|js)$/))) return clean(m[1].replace(/\./g, '/').replace(/_index$/, ''));
  return null;
}

// Router config files: path ↔ component, so a component maps to the URL that renders it.
const routeByFile = new Map(); // app file -> Set(route)
for (const f of appFiles) {
  const fr = fileRoute(f);
  if (fr) (routeByFile.get(f) ?? routeByFile.set(f, new Set()).get(f)).add(fr);
}
for (const f of appFiles.filter((x) => isSource(x))) {
  const t = textOf(f);
  if (!/\bpath\s*[:=]\s*\{?\s*['"`]\//.test(t)) continue;
  const imports = new Map();
  for (const m of t.matchAll(/import\s+(?:(\w+)|\{([^}]+)\})\s+from\s+['"`]([^'"`]+)['"`]/g)) {
    const target = resolveImport(f, m[3]);
    if (!target) continue;
    if (m[1]) imports.set(m[1], target);
    if (m[2]) for (const n of m[2].split(',')) imports.set(n.split(/\s+as\s+/).pop().trim(), target);
  }
  for (const m of t.matchAll(/(?:lazy\(\s*\(\)\s*=>\s*import\(\s*['"`]([^'"`]+)['"`]|(\w+)\s*=\s*lazy\()/g)) if (m[1] && m[2]) imports.set(m[2], resolveImport(f, m[1]));
  const lines = t.split('\n');
  lines.forEach((line, i) => {
    const pm = line.match(/\bpath\s*[:=]\s*\{?\s*['"`](\/[^'"`]*)['"`]/);
    if (!pm) return;
    // The route's own entry: this line and the next few, stopping at the next route.
    let end = i + 1;
    while (end < Math.min(lines.length, i + 5) && !/\bpath\s*[:=]/.test(lines[end])) end++;
    const window = lines.slice(i, end).join('\n');
    for (const cm of window.matchAll(/(?:element|component|Component)\s*[:=]\s*\{?\s*<?\s*(\w+)|import\(\s*['"`]([^'"`]+)['"`]/g)) {
      const target = cm[1] ? imports.get(cm[1]) : resolveImport(f, cm[2]);
      if (target) (routeByFile.get(target) ?? routeByFile.set(target, new Set()).get(target)).add(pm[1]);
    }
    // Every component in the element, not just the first: <Guard><Page /></Guard>.
    for (const jm of window.matchAll(/<([A-Z][\w$]*)/g)) {
      const target = imports.get(jm[1]);
      if (target) (routeByFile.get(target) ?? routeByFile.set(target, new Set()).get(target)).add(pm[1]);
    }
  });
}

// ─── 6. Follow the change through the import graph ──────────────────────────

const appChanged = changed.filter((c) => ['app', 'app-text', 'app-style'].includes(c.kind));
const appSourceFiles = appFiles.filter((f) => isSource(f) || /\.html?$/.test(f)).concat(projectFiles.filter((f) => LOCALE_RE.test(toPosix(f))));
const stillInAppMemo = new Map();
function stillInApp(text) {
  if (!stillInAppMemo.has(text)) stillInAppMemo.set(text, appSourceFiles.some((f) => textOf(f).includes(text)));
  return stillInAppMemo.get(text);
}
const appFileCount = appFiles.length || 1;
const runAll = [];

function dependentsOf(file, maxDepth = 8) {
  const found = new Map([[file, null]]);
  let frontier = [file];
  for (let d = 0; d < maxDepth && frontier.length; d++) {
    const next = [];
    for (const f of frontier) for (const g of importers.get(f) ?? []) {
      if (!found.has(g)) (found.set(g, f), next.push(g));
    }
    frontier = next;
  }
  found.delete(file);
  return found; // dependent -> the file it imports on the way
}
const chainTo = (deps, from, target) => {
  const chain = [from];
  let cur = from;
  while (deps.get(cur) && chain.length < 12) chain.push((cur = deps.get(cur)));
  return chain.reverse().map(rel).join(' → ') || rel(target);
};

const signals = { uiTextRemoved: new Map(), uiTextAdded: new Map(), replaced: [], testIds: new Map(), routes: new Map(), apiPaths: new Map() };
const addSig = (map, key, entry) => {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(entry);
};
const affectedRoutes = new Map(); // route -> [{via, confidence}]
const changeNotes = [];

for (const c of appChanged) {
  const where = (l) => `${toPosix(c.path)}:${l.line}`;
  // UI text, paired per hunk so a rename "Save" → "Save changes" is seen as one change.
  const byHunk = new Map();
  for (const side of ['removed', 'added']) for (const l of c[side]) {
    const h = byHunk.get(l.hunk) ?? byHunk.set(l.hunk, { removed: [], added: [] }).get(l.hunk);
    for (const s of textSignals(l.text, c.abs)) h[side].push({ s, at: where(l) });
    for (const s of testIdSignals(l.text)) addSig(signals.testIds, s, { side, at: where(l) });
    for (const r of routeSignals(l.text)) addSig(signals.routes, r, { side, at: where(l) });
    for (const a of apiSignals(l.text)) addSig(signals.apiPaths, a, { side, at: where(l) });
  }
  // Net change over the whole file: text that only moved (removed in one hunk, added in another)
  // isn't removed. Removed text still found anywhere in the app source isn't removed either.
  const allRemoved = new Set([...byHunk.values()].flatMap((h) => h.removed.map((x) => x.s)));
  const allAdded = new Set([...byHunk.values()].flatMap((h) => h.added.map((x) => x.s)));
  for (const h of byHunk.values()) {
    const goneOnly = h.removed.filter((x) => !allAdded.has(x.s) && !stillInApp(x.s));
    const newOnly = h.added.filter((x) => !allRemoved.has(x.s));
    goneOnly.forEach((x) => addSig(signals.uiTextRemoved, x.s, { at: x.at }));
    newOnly.forEach((x) => addSig(signals.uiTextAdded, x.s, { at: x.at }));
    // A rename: the same number of texts gone and new in one hunk, paired in order.
    if (goneOnly.length && goneOnly.length === newOnly.length) goneOnly.forEach((x, i) => signals.replaced.push({ from: x.s, to: newOnly[i].s, at: newOnly[i].at }));
  }
  // File-based route renamed or removed.
  const oldRoute = c.status !== 'added' ? fileRoute(c.oldAbs) : null;
  const newRoute = c.status !== 'deleted' ? fileRoute(c.abs) : null;
  if (oldRoute && oldRoute !== newRoute) addSig(signals.routes, oldRoute, { side: 'removed', at: `${toPosix(c.oldPath)} (${c.status})` });
  if (newRoute && oldRoute !== newRoute) addSig(signals.routes, newRoute, { side: 'added', at: toPosix(c.path) });

  if (c.status === 'deleted') continue;

  // A locale file: follow the keys that changed to the code that uses them. Following its
  // importers would reach every page through the translation helper.
  if (c.kind === 'app-text') {
    const keys = localeKeysChanged(c);
    c.localeKeys = keys;
    const quoted = keys.flatMap((k) => [`'${k}'`, `"${k}"`, `\`${k}\``]);
    const users = appSourceFiles.filter((f) => !LOCALE_RE.test(toPosix(f)) && quoted.some((q) => textOf(f).includes(q)));
    for (const u of users) {
      const k = keys.find((x) => [`'${x}'`, `"${x}"`, `\`${x}\``].some((q) => textOf(u).includes(q)));
      routesUsing(u, toPosix(c.path), `uses "${k}" from ${toPosix(c.path)} (${rel(u)})`);
    }
    c.dependents = users.length;
    continue;
  }
  // Only TypeScript types changed: nothing changes at run time for the code that imports it.
  if (typeOnlyChange(c)) {
    c.typeOnly = true;
    changeNotes.push(`${toPosix(c.path)}: only TypeScript types changed; not followed to the code that imports it`);
    continue;
  }

  // Which pages and routes use this file.
  const deps = routesUsing(c.abs, toPosix(c.path));
  c.dependents = deps.size;
  if (isSource(c.abs) && deps.size >= Math.max(20, appFileCount * 0.5)) runAll.push(`${toPosix(c.path)} is used by ${deps.size} of ${appFileCount} app files`);
}

// The pages (routes) that render `file`: its own route and the routes of the files importing it.
// `why`, when given, explains the link in the reason ("calls DELETE /api/<resource>/:id …").
function routesUsing(file, changedAt, why) {
  const deps = dependentsOf(file);
  for (const r of routeByFile.get(file) ?? []) addSig(affectedRoutes, r, { changed: changedAt, via: rel(file), why, confidence: 'changed file' });
  for (const [d] of deps) for (const r of routeByFile.get(d) ?? []) addSig(affectedRoutes, r, { changed: changedAt, via: chainTo(deps, d, file), why, confidence: 'imported by the page' });
  return deps;
}

// Keys whose lines changed in a JSON locale file, as dotted paths ("<section>.<key>", flat or
// nested). Parents come from the file as it is now.
function localeKeysChanged(c) {
  const lines = textOf(c.abs).split('\n');
  const parentsAt = [];
  const stack = [];
  lines.forEach((line, i) => {
    parentsAt[i + 1] = stack.filter(Boolean);
    const code = line.replace(/"(?:\\.|[^"\\])*"/g, (s) => (s.length > 2 ? '"x"' : s));
    const open = line.match(/^\s*"((?:\\.|[^"\\])*)"\s*:\s*[{[]/);
    for (const ch of code) {
      if (ch === '{' || ch === '[') stack.push(null);
      else if ((ch === '}' || ch === ']') && stack.length) stack.pop();
    }
    if (open && stack.length) stack[stack.length - 1] = open[1];
  });
  const keys = new Set();
  const keyOf = (text, line) => {
    const m = text.match(/^\s*"((?:\\.|[^"\\])*)"\s*:\s*[^{[\s]/);
    // Paths without the root object, which has no key.
    if (m) keys.add([...(parentsAt[line] ?? []), m[1]].join('.'));
  };
  c.added.forEach((l) => keyOf(l.text, l.line));
  c.removed.forEach((l) => keyOf(l.text, l.newAt));
  return [...keys];
}

// True when every changed line of a TypeScript file is inside a type alias or interface, or is an
// import of types, blank, or a comment.
function typeOnlyChange(c) {
  if (!/\.(m|c)?tsx?$/.test(c.path) || c.status === 'added') return false;
  const lines = [...c.added.map((l) => [l.line, l.text]), ...c.removed.map((l) => [l.newAt, l.text])];
  let real = 0;
  for (const [n, text] of lines) {
    const tt = text.trim();
    if (!tt || /^(\/\/|\/\*|\*)/.test(tt)) continue;
    real++;
    if (/^(?:import|export)\s+type\s/.test(tt)) continue;
    const d = declAt(c.abs, indexOfLine(c.abs, n));
    if (!d || d.kind !== 'type') return false;
  }
  return real > 0;
}

// Changed lines that hold code: [line in the new file, text]. Blank and comment-only lines are
// left out, so a new comment doesn't count as a change to the statement above it.
function changedCodeLines(c) {
  const skelLines = skelOf(c.abs).split('\n');
  const added = c.added.filter((l) => skelLines[l.line - 1]?.trim()).map((l) => [l.line, l.text]);
  const removed = c.removed.filter((l) => l.text.trim() && !/^\s*(\/\/|\/\*|\*)/.test(l.text)).map((l) => [l.newAt, l.text]);
  return [...added, ...removed];
}

// ─── 6b. Server route handlers ──────────────────────────────────────────────
// A change inside a handler, or in code a handler uses (a helper in the same file, an exported
// function or constant from another module), changes that endpoint even though its route line
// is untouched. Endpoints then reach tests two ways: tests that call the API, and pages whose
// code calls it.

const HANDLER_RE = /\b(?:app|router|server|fastify|api|route|routes|r)\s*\.\s*(get|post|put|patch|delete|all)\s*\(\s*(['"`])(\/[^'"`\s]*)\2/g;
const handlersMemo = new Map();
function handlersIn(f) {
  if (handlersMemo.has(f)) return handlersMemo.get(f);
  const hs = [];
  if (isSource(f)) {
    const t = textOf(f);
    const skel = skelOf(f);
    for (const m of t.matchAll(HANDLER_RE)) {
      if (skel[m.index] === ' ') continue;
      const open = t.indexOf('(', m.index);
      hs.push({ method: m[1].toUpperCase(), path: m[3], start: m.index, end: closeAt(skel, open), line: lineOfIndex(f, m.index) });
    }
    // NestJS: @Controller('<prefix>') with @Get(':id') on a method.
    const ctrl = t.match(/@Controller\(\s*['"`]([^'"`]*)['"`]/);
    for (const m of t.matchAll(/@(Get|Post|Put|Patch|Delete|All)\s*\(\s*(?:['"`]([^'"`]*)['"`])?\s*\)/g)) {
      if (skel[m.index] === ' ') continue;
      const bodyOpen = skel.indexOf('{', m.index + m[0].length);
      if (bodyOpen < 0) continue;
      const p = '/' + [ctrl?.[1], m[2]].filter(Boolean).join('/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
      hs.push({ method: m[1].toUpperCase(), path: p, start: m.index, end: closeAt(skel, bodyOpen), line: lineOfIndex(f, m.index) });
    }
  }
  handlersMemo.set(f, hs);
  return hs;
}

const handlerChanges = new Map(); // "METHOD /path" -> [{ method, path, at, via, handler }]
const addHandlerChange = (h, f, at, via) => {
  const key = `${h.method} ${h.path}`;
  if ((handlerChanges.get(key) ?? []).some((e) => e.at === at)) return;
  addSig(handlerChanges, key, { method: h.method, path: h.path, at, via, handler: `${rel(f)}:${h.line}` });
};

// Names a file imports from `from`: local name -> imported name ('*' for a namespace, 'default').
function importedNames(f, from) {
  const res = new Map();
  for (const m of textOf(f).matchAll(/import\s+(?!type\s)([\s\S]*?)\s+from\s*['"`]([^'"`]+)['"`]/g)) {
    if (resolveImport(f, m[2]) !== from) continue;
    const clause = m[1];
    const def = clause.match(/^([A-Za-z_$][\w$]*)/);
    if (def) res.set(def[1], 'default');
    const ns = clause.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/);
    if (ns) res.set(ns[1], '*');
    const named = clause.match(/\{([^}]*)\}/);
    if (named) for (const part of named[1].split(',')) {
      const p = part.trim().replace(/^type\s+/, '');
      if (!p || part.trim().startsWith('type ')) continue;
      const [imported, local] = p.split(/\s+as\s+/).map((s) => s.trim());
      res.set(local ?? imported, imported);
    }
  }
  return res;
}

// Spread a change through `f`: `seeds` are local names whose code changed. Handlers using them
// change; so do other declarations using them, and, through exports, the modules importing them.
function spreadChange(f, seeds, at, via, depth = 0, seen = new Set()) {
  const key = `${f}|${[...seeds].sort().join(',')}`;
  if (seen.has(key) || depth > 4 || !seeds.size) return;
  seen.add(key);
  const skel = skelOf(f);
  const names = new Set(seeds);
  let grew = true;
  while (grew) {
    grew = false;
    const re = wordRe(names);
    for (const d of declarationsOf(f)) {
      if (!d.name || names.has(d.name) || d.kind === 'type' || d.kind === 'import') continue;
      if (re.test(skel.slice(d.start, d.end))) (names.add(d.name), (grew = true));
    }
  }
  const re = wordRe(names);
  for (const h of handlersIn(f)) {
    const used = [...names].find((n) => wordRe([n]).test(skel.slice(h.start, h.end)));
    if (used) addHandlerChange(h, f, at, [...via, used].filter((x, i, a) => x !== a[i - 1]).join(' → '));
  }
  // Exported names reach the modules that import them.
  const exported = new Set(
    declarationsOf(f)
      .filter((d) => d.exported && d.name && names.has(d.name))
      .map((d) => (/^export\s+default\s/.test(textOf(f).slice(d.start, d.start + 20)) ? 'default' : d.name)),
  );
  for (const m of textOf(f).matchAll(/export\s*\{([^}]*)\}/g)) for (const part of m[1].split(',')) {
    const [local, as] = part.trim().split(/\s+as\s+/).map((s) => s.trim());
    if (names.has(local)) exported.add(as ?? local);
  }
  if (!exported.size || !re) return;
  for (const g of importers.get(f) ?? []) {
    if (testSet.has(g) || supportOf.has(g)) continue;
    const local = new Set();
    for (const [l, imported] of importedNames(g, f)) if (imported === '*' || exported.has(imported)) local.add(l);
    if (local.size) spreadChange(g, local, at, [...via, [...local].join(', ')], depth + 1, seen);
  }
}

for (const c of appChanged) {
  if (c.status === 'deleted' || c.typeOnly || c.kind !== 'app' || !isSource(c.abs)) continue;
  const seeds = new Map(); // local name -> first changed line
  for (const [n] of changedCodeLines(c)) {
    const idx = indexOfLine(c.abs, n);
    const at = `${toPosix(c.path)}:${n}`;
    const inHandler = handlersIn(c.abs).filter((h) => h.start <= idx && idx < h.end);
    inHandler.forEach((h) => addHandlerChange(h, c.abs, at, 'handler body'));
    if (inHandler.length) continue;
    const d = declAt(c.abs, idx);
    if (d?.name && d.kind !== 'type' && d.kind !== 'import' && !seeds.has(d.name)) seeds.set(d.name, at);
  }
  for (const [name, at] of seeds) spreadChange(c.abs, new Set([name]), at, [name]);
}

// Pages whose code calls a changed endpoint: their routes are affected too.
const METHOD_NEAR_RE = /['"`](GET|POST|PUT|PATCH|DELETE)['"`]|method\s*:\s*['"`](\w+)['"`]|\.\s*(get|post|put|patch|delete)\s*(?:<[^>]*>)?\s*\(\s*$/i;
const literalPath = (v) => cleanPathLiteral(v.replace(/\$\{[^}]*\}/g, 'x'));
function cleanPathLiteral(s) {
  return s.replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0] || '/';
}
function methodNear(text, index) {
  // The call around the literal: look back on its line and the one before.
  const from = Math.max(0, text.lastIndexOf('\n', text.lastIndexOf('\n', index - 1) - 1));
  const before = text.slice(from, index);
  const after = text.slice(index, text.indexOf('\n', index) >= 0 ? text.indexOf('\n', index) : text.length);
  const m = (before.match(new RegExp(METHOD_NEAR_RE.source, 'gi')) ?? []).pop()?.match(METHOD_NEAR_RE) ?? after.match(/^[^)]*method\s*:\s*['"`](\w+)['"`]/i);
  return m ? (m[1] ?? m[2] ?? m[3]).toUpperCase() : null;
}
const handlerWhy = (e) => (e.via === 'handler body' ? `handler changed (${e.at})` : `handler uses changed code: ${e.via} (${e.at})`);
const handlerRegexMemo = new Map();
function handlerMatches(h, literal, method) {
  if (method && h.method !== 'ALL' && method !== h.method) return false;
  if (!handlerRegexMemo.has(h.path)) handlerRegexMemo.set(h.path, new RegExp('^' + h.path.replace(/[.+?^${}()|\\]/g, '\\$&').replace(/\/:\w+\??/g, '/[^/]+').replace(/\*/g, '.*') + '/?$'));
  return handlerRegexMemo.get(h.path).test(literalPath(literal));
}
if (handlerChanges.size) {
  const serverFiles = new Set(projectFiles.filter((f) => handlersIn(f).length));
  for (const f of appSourceFiles) {
    if (serverFiles.has(f) || LOCALE_RE.test(toPosix(f))) continue;
    const t = textOf(f);
    if (!/\/(?:api|v\d+|graphql|rest)\b/.test(t)) continue;
    for (const m of t.matchAll(STRING_RE)) {
      if (!/^(?:https?:\/\/[^/'"`\s]+)?\/[\w/${}.:-]*$/.test(m[2])) continue;
      const method = methodNear(t, m.index);
      for (const [key, entries] of handlerChanges) {
        const e = entries[0];
        if (!handlerMatches(e, m[2], method)) continue;
        routesUsing(f, e.at, `calls ${key} (${rel(f)}:${lineOfIndex(f, m.index)}), whose ${handlerWhy(e)}`);
      }
    }
  }
}

// A path or test id on both sides of a file's diff only had its line edited: not a change.
for (const map of [signals.routes, signals.apiPaths, signals.testIds]) {
  for (const [key, entries] of map) {
    const kept = entries.filter((e) => !entries.some((o) => o.side !== e.side && o.at.split(':')[0] === e.at.split(':')[0]));
    if (kept.length) map.set(key, kept);
    else map.delete(key);
  }
}

for (const c of changed) {
  const p = toPosix(c.path);
  if (c.kind === 'dependencies') runAll.push(`dependencies changed (${p})`);
  else if (c.kind === 'build-config') runAll.push(`build or framework config changed (${p})`);
  else if (c.kind === 'env') runAll.push(`environment file changed (${p})`);
  else if (c.kind === 'test-config') runAll.push(`Playwright config or global setup changed (${p})`);
  else if (c.kind === 'test-support' && testFilesUsing(c.abs).length >= Math.max(3, testFiles.length * 0.5)) runAll.push(`${p} is used by ${testFilesUsing(c.abs).length} of ${testFiles.length} test files`);
  else if (c.kind === 'app-style') changeNotes.push(`${p}: style change; functional tests rarely catch visual changes`);
}

// ─── 7. Match against the Playwright tests ──────────────────────────────────


const norm = (s) => strip(s).toLowerCase();
// Whole-word containment, the way Playwright's default (non-exact) text matching finds "Save" in
// "Save changes" but a reader wouldn't call "Save" part of "Changes saved".
const hasWords = (hay, needle) => new RegExp(`(^|[^\\p{L}\\p{N}])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(hay);
const routeRegex = (r) => new RegExp('^' + r.replace(/[.+?^${}()|\\]/g, '\\$&').replace(/\/:\w+\??/g, '/[^/]+').replace(/\/\*$/, '(/.*)?').replace(/\*/g, '.*') + '/?$');
const cleanPath = (s) => s.replace(/^https?:\/\/[^/]+/, '').replace(/^\*\*/, '').replace(/\*+$/, '').split(/[?#]/)[0] || '/';
const routeMatches = (route, used) => {
  const u = cleanPath(used);
  try {
    return routeRegex(route).test(u) || (route.length > 1 && (u === route || u.startsWith(route.endsWith('/') ? route : route + '/')));
  } catch {
    return u === route;
  }
};

const selection = new Map(); // test file -> { whole: reasons[], tests: Map(line -> {title, reasons, likelyBreak}) }
const pick = (file, test, reason, likelyBreak = false) => {
  const s = selection.get(file) ?? selection.set(file, { whole: [], tests: new Map() }).get(file);
  if (!test) {
    if (!s.whole.includes(reason)) s.whole.push(reason);
    if (likelyBreak) s.wholeBreak = true;
    return;
  }
  const e = s.tests.get(test.line) ?? s.tests.set(test.line, { title: test.title, reasons: [], likelyBreak: false }).get(test.line);
  if (!e.reasons.includes(reason)) e.reasons.push(reason);
  e.likelyBreak ||= likelyBreak;
};
const appHits = new Map(); // changed app file -> number of test hits
const hitFor = (at) => {
  const file = at.split(':')[0];
  appHits.set(file, (appHits.get(file) ?? 0) + 1);
};

// Where a hit in test code lands: one test, the tests a hook runs for, a whole test file, or the
// tests that reach a support file's code (see testsReaching).
function attribute(file, index, reason, likelyBreak) {
  if (testSet.has(file)) {
    const ts = testsAt(file, index);
    if (ts) ts.forEach((t) => pick(rel(file), t, reason, likelyBreak));
    else pick(rel(file), null, reason, likelyBreak);
    return;
  }
  const r = testsReaching(file, index);
  const where = `in ${rel(file)}:${lineOfIndex(file, index)}${r.via ? `, ${r.via}` : ''}`;
  const note = r.lowConfidence ? '; low confidence: no test was found that uses it by name' : '';
  for (const x of r.tests) pick(rel(x.file), x.test, `${reason} (${where}${note})`, likelyBreak);
}

const scanFiles = [...testFiles, ...supportOf.keys()];
const removedTexts = [...signals.uiTextRemoved.keys()];
const addedTexts = [...signals.uiTextAdded.keys()];
const routeKeys = new Set([...signals.routes.keys(), ...affectedRoutes.keys(), ...signals.apiPaths.keys()]);

for (const f of scanFiles) {
  const t = textOf(f);
  // Strings and regex sources in test code.
  const literals = [];
  for (const m of t.matchAll(STRING_RE)) literals.push({ v: m[2], index: m.index });
  for (const m of t.matchAll(/(?<![\w$)\]])\/((?:\\.|[^/\n\\])+)\/[gimsuy]*/g)) literals.push({ v: m[1].replace(/\\(.)/g, '$1'), index: m.index });
  for (const { v, index } of literals) {
    const nv = norm(v);
    if (nv.length < 2) continue;
    // UI text the change removed or replaced.
    for (const r of removedTexts) {
      const nr = norm(r);
      const refers = nv === nr || (nv.length >= 3 && hasWords(nr, nv)) || (nr.length >= 6 && hasWords(nv, nr));
      if (!refers) continue;
      // A test string that is only part of the removed text ("Premium" in "Premium — $59") matters
      // only if it is gone from the app too.
      const inApp = stillInApp(v.trim());
      if (nv !== nr && inApp) continue;
      // Still found after the change: the new text contains what the test looks for, or it is
      // still somewhere in the app source.
      const stillThere = inApp || addedTexts.some((a) => hasWords(norm(a), nv));
      const to = signals.replaced.find((x) => norm(x.from) === nr)?.to;
      const at = signals.uiTextRemoved.get(r)[0].at;
      hitFor(at);
      attribute(f, index, `uses text "${r}" that the change ${to ? `replaced with "${to}"` : 'removed'} (${at})`, !stillThere);
    }
    for (const a of addedTexts) {
      const na = norm(a);
      // One word ("Confirm") is too common to tie a test to new text that merely contains it.
      if (nv === na || (nv.length >= 3 && /\s/.test(nv) && hasWords(na, nv) && !removedTexts.some((r) => hasWords(norm(r), nv)))) {
        const at = signals.uiTextAdded.get(a)[0].at;
        hitFor(at);
        attribute(f, index, `uses text "${a}" added or moved by the change (${at})`, false);
      }
    }
    // Test ids.
    for (const [id, entries] of signals.testIds) {
      if (nv === norm(id) || v.includes(`"${id}"`) || v.includes(`'${id}'`) || v.includes(`=${id}]`)) {
        const removedOnly = entries.every((e) => e.side === 'removed');
        hitFor(entries[0].at);
        attribute(f, index, `uses test id "${id}" ${removedOnly ? 'that the change removed' : 'changed'} (${entries[0].at})`, removedOnly);
      }
    }
    // Routes and API paths.
    if (/^(?:https?:\/\/[^'"`\s]+)?\/|^\*\*\//.test(v)) {
      for (const r of routeKeys) {
        if (!routeMatches(r, v)) continue;
        const def = signals.routes.get(r) ?? signals.apiPaths.get(r);
        const removed = def && def.every((e) => e.side === 'removed');
        if (def) {
          hitFor(def[0].at);
          attribute(f, index, `uses ${r} whose definition ${removed ? 'the change removed' : 'changed'} (${def[0].at})`, removed);
        }
        for (const a of affectedRoutes.get(r) ?? []) {
          hitFor(a.changed);
          attribute(f, index, a.why ? `opens ${r}, which ${a.why}` : `opens ${r}, which renders changed code (${a.via})`, false);
        }
      }
      // API calls to an endpoint whose handler changed (request.post('/api/<resource>'), page.route, …).
      if (handlerChanges.size) {
        const method = /(?:route|waitForResponse|waitForRequest)\s*\(\s*$/.test(t.slice(Math.max(0, index - 40), index)) ? null : methodNear(t, index);
        for (const [key, entries] of handlerChanges) {
          if (!handlerMatches(entries[0], v, method)) continue;
          for (const e of entries) hitFor(e.at);
          attribute(f, index, `calls ${key}, whose ${handlerWhy(entries[0])}`, false);
        }
      }
    }
  }
}

// Tests that import changed app code directly (component tests, shared constants).
for (const c of appChanged) for (const [d] of c.status === 'deleted' ? [] : dependentsOf(c.abs)) {
  if (testSet.has(d) || supportOf.has(d)) {
    hitFor(toPosix(c.path));
    attribute(d, 0, `imports changed ${toPosix(c.path)}`, false);
  }
}
// Test code changed in this change set.
for (const c of changed.filter((x) => x.kind === 'test' || x.kind === 'test-support')) {
  if (c.status === 'deleted') continue;
  const lines = changedCodeLines(c).map(([n]) => n);
  if (!lines.length) {
    changeNotes.push(`${toPosix(c.path)}: only comments or blank lines changed`);
    continue;
  }
  if (c.kind === 'test') {
    const tests = testsIn(c.abs);
    const touched = new Set();
    let outside = false;
    for (const n of lines) {
      const ts = testsAt(c.abs, indexOfLine(c.abs, n));
      if (ts) ts.forEach((x) => touched.add(x));
      else if (textOf(c.abs).split('\n')[n - 1]?.trim()) outside = true;
    }
    if (touched.size && !outside && touched.size < tests.length) touched.forEach((x) => pick(rel(c.abs), x, 'changed in this change set'));
    else pick(rel(c.abs), null, 'changed in this change set');
  } else {
    // A changed page object, fixture or helper: the tests that reach the changed code.
    for (const n of new Set(lines)) {
      const r = testsReaching(c.abs, indexOfLine(c.abs, n));
      const why = `uses ${toPosix(c.path)}${r.via ? ` (${r.via})` : ''}, changed in this change set${r.lowConfidence ? '; low confidence' : ''}`;
      for (const x of r.tests) pick(rel(x.file), x.test, why);
    }
  }
}

// ─── 8. Output ──────────────────────────────────────────────────────────────

const selected = [...selection.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([file, s]) => ({
  file,
  whole: s.whole.length > 0,
  wholeLikelyBreak: Boolean(s.wholeBreak),
  likelyBreak: Boolean(s.wholeBreak) || [...s.tests.values()].some((x) => x.likelyBreak),
  reasons: s.whole,
  tests: [...s.tests.entries()].map(([line, x]) => ({ line, title: x.title, likelyBreak: x.likelyBreak, reasons: x.reasons })),
}));
const runArgs = runAll.length ? [] : selected.flatMap((s) => (s.whole ? [s.file] : s.tests.map((x) => `${s.file}:${x.line}`)));
const counts = {};
for (const c of changed) counts[c.kind] = (counts[c.kind] ?? 0) + 1;

const appWithoutTests = appChanged
  .filter((c) => !appHits.has(toPosix(c.path)) && c.kind !== 'app-style' && !c.typeOnly)
  .map((c) => ({ file: toPosix(c.path), status: c.status, dependents: c.dependents ?? 0, routes: [...(routeByFile.get(c.abs) ?? [])] }));
const mapToObj = (m, f = (v) => v) => Object.fromEntries([...m.entries()].map(([k, v]) => [k, f(v)]));

const result = {
  ok: true,
  changeSet,
  warnings,
  files: changed.map((c) => ({ file: toPosix(c.path), ...(c.oldPath && c.oldPath !== c.path ? { from: toPosix(c.oldPath) } : {}), status: c.status, kind: c.kind, added: c.added.length, removed: c.removed.length, ...(c.dependents ? { dependents: c.dependents } : {}) })),
  countsByKind: counts,
  runAll: { required: runAll.length > 0, reasons: runAll },
  signals: {
    uiTextRemoved: mapToObj(signals.uiTextRemoved, (v) => v.map((e) => e.at)),
    uiTextAdded: mapToObj(signals.uiTextAdded, (v) => v.map((e) => e.at)),
    replaced: signals.replaced,
    testIds: mapToObj(signals.testIds),
    routes: mapToObj(signals.routes),
    apiPaths: mapToObj(signals.apiPaths),
    handlers: mapToObj(handlerChanges, (v) => v.map((e) => ({ at: e.at, via: e.via, handler: e.handler }))),
  },
  affectedRoutes: mapToObj(affectedRoutes),
  playwright: { configs: pwConfigs.map(rel), testFiles: testFiles.length, supportFiles: supportOf.size },
  selected,
  appChangesWithoutTests: appWithoutTests,
  notes: changeNotes,
  runArgs,
};

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.resolve(opt('--out') ?? path.join('.amikoo', 'impact', stamp));
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'impact.json'), JSON.stringify(result, null, 2) + '\n');
if (diffText) fs.writeFileSync(path.join(outDir, 'change.diff'), diffText);

const cap = (o, n) => Object.fromEntries(Object.entries(o).slice(0, n));
out({
  ok: true,
  changeSet,
  warnings,
  countsByKind: counts,
  runAll: result.runAll,
  signals: {
    uiTextRemoved: Object.keys(result.signals.uiTextRemoved).slice(0, 30),
    uiTextAdded: Object.keys(result.signals.uiTextAdded).slice(0, 30),
    replaced: signals.replaced.slice(0, 20).map((r) => `${r.from} → ${r.to}`),
    testIds: Object.keys(result.signals.testIds),
    routes: Object.keys(result.signals.routes),
    apiPaths: Object.keys(result.signals.apiPaths),
    handlers: Object.keys(result.signals.handlers),
  },
  affectedRoutes: Object.keys(cap(result.affectedRoutes, 30)),
  playwright: result.playwright,
  selected: {
    testFiles: selected.length,
    tests: selected.reduce((s, x) => s + (x.whole ? 0 : x.tests.length), 0),
    wholeFiles: selected.filter((x) => x.whole).length,
    likelyBreak: selected.flatMap((s) => [...(s.wholeLikelyBreak ? [`${s.file} (whole file)`] : []), ...s.tests.filter((x) => x.likelyBreak).map((x) => `${s.file}:${x.line} ${x.title}`)]).slice(0, 30),
  },
  appChangesWithoutTests: appWithoutTests.map((a) => a.file),
  notes: changeNotes,
  runArgs,
  details: rel(path.join(outDir, 'impact.json')),
  diff: diffText ? rel(path.join(outDir, 'change.diff')) : undefined,
});

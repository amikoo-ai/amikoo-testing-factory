#!/usr/bin/env node
// Checks that a test repair kept the test's assertions. Run from the project root.
//
//   node assertion-guard.mjs save <file or folder>...   snapshot before editing; prints an id
//   node assertion-guard.mjs check <id>                 compare the files now with the snapshot
//
// `save` copies the given JS/TS files (folders: every JS/TS file inside) to
// .amikoo/repairs/<id>/. `check` compares each test's assertions before and after,
// matched test by test and assertion by assertion, and lists findings:
//
//   violation           never allowed in a repair: an assertion removed, weakened, negated or
//                       made soft; a test removed; skip/fixme/fail/only, retries, fixed waits,
//                       or swallowed errors added
//   needs-justification allowed only for a spec change (cite the commit) or with the user's
//                       approval: an expected value or matcher changed, a timeout raised,
//                       force: true, an assertion made conditional on page state
//   info                expected in repairs: a locator (assertion subject) changed, an assertion added
//
// Static and read-only on the project. Prints one JSON object; exit 1 when there are violations.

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

const [command, ...rest] = process.argv.slice(2);
const cwd = process.cwd();
const rel = (p) => path.relative(cwd, p).split(path.sep).join('/') || '.';

function out(obj, code = 0) {
  writeStdout(JSON.stringify(obj, null, 2) + '\n');
  process.exit(code);
}

const CODE_RE = /\.(c|m)?[jt]sx?$/;
const SKIP_DIRS = new Set(['node_modules', '.git', '.amikoo', 'dist', 'build', 'out', 'coverage', 'playwright-report', 'test-results']);
const MAX_FILES = 5000;

// A path given on the command line is followed even when it is a symlink. Inside a folder,
// symlinked entries are skipped: a symlinked node_modules would be snapshotted, and a link to a
// parent folder loops until the system refuses (ELOOP).
function codeFilesIn(p, found = []) {
  const st = fs.statSync(p);
  if (st.isFile()) {
    if (CODE_RE.test(p)) found.push(p);
    return found;
  }
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    if (found.length > MAX_FILES) break;
    const full = path.join(p, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) codeFilesIn(full, found);
    } else if (e.isFile() && CODE_RE.test(e.name)) found.push(full);
  }
  return found;
}

// ─── save ───────────────────────────────────────────────────────────────────

if (command === 'save') {
  if (!rest.length) out({ ok: false, error: 'Usage: assertion-guard.mjs save <file or folder>...' }, 2);
  const missing = rest.filter((p) => !fs.existsSync(p));
  if (missing.length) out({ ok: false, error: `Not found: ${missing.join(', ')}` }, 2);
  const roots = rest.map((p) => path.resolve(p));
  const files = [...new Set(roots.flatMap((r) => codeFilesIn(r)))];
  if (files.length > MAX_FILES) out({ ok: false, error: `More than ${MAX_FILES} files; save the test and the files it imports instead.` }, 2);
  if (files.some((f) => path.relative(cwd, f).startsWith('..'))) out({ ok: false, error: 'Save files inside the project only.' }, 2);
  const id = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(cwd, '.amikoo', 'repairs', id);
  for (const f of files) {
    const dest = path.join(dir, 'before', path.relative(cwd, f));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(f, dest);
  }
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({ id, savedAt: new Date().toISOString(), roots: roots.map(rel), files: files.map(rel) }, null, 2) + '\n',
  );
  out({ ok: true, id, files: files.length, snapshot: rel(dir) });
}

if (command !== 'check' || !rest[0]) {
  out({ ok: false, error: 'Usage: assertion-guard.mjs save <file or folder>... | check <id>' }, 2);
}

// ─── Parsing ────────────────────────────────────────────────────────────────
// A code skeleton blanks comments and string contents (newlines kept), so brace and
// paren matching and pattern searches only see code. Regex literals aren't recognised.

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

function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

// Index just past the bracket closing the one at openIdx.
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

const squash = (s) => s.replace(/\s+/g, ' ').replace(/\s*([(){}[\],.:])\s*/g, '$1').trim();
// Same quotes everywhere so 'x' and "x" compare equal; template literals without ${} too.
const normQuotes = (s) => s.replace(/"((?:\\.|[^"\\])*)"/g, "'$1'").replace(/`((?:\\.|[^`\\$])*)`/g, "'$1'");
const norm = (s) => normQuotes(squash(s)).replace(/,\s*$/, '');

const CALL_RE = /(?<![\w.$])((?:test\.describe|describe|context|suite|xdescribe|it|xit|specify|test)(?:\.(?:only|skip|fixme|fail|serial|parallel))*)\s*\(\s*(['"`])/g;

function findTests(text, skel) {
  const blocks = [];
  for (const m of text.matchAll(CALL_RE)) {
    if (skel[m.index] !== text[m.index]) continue;
    let title = '';
    for (let i = m.index + m[0].length; i < text.length && text[i] !== m[2]; i++) title += text[i] === '\\' ? text[++i] : text[i];
    const openIdx = text.indexOf('(', m.index + m[1].length);
    blocks.push({ kind: /describe|context|suite/.test(m[1]) ? 'describe' : 'test', title: title.replace(/\s+/g, ' ').trim(), start: m.index, end: closeAt(skel, openIdx), line: lineAt(text, m.index) });
  }
  const describes = blocks.filter((b) => b.kind === 'describe');
  return blocks
    .filter((b) => b.kind === 'test')
    .map((t) => ({
      ...t,
      key: [...describes.filter((d) => d.start < t.start && d.end >= t.end).sort((a, b) => a.start - b.start).map((d) => d.title), t.title].join(' › '),
    }));
}

// Split a call's argument text at top-level commas.
function splitArgs(text, skel) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < skel.length; i++) {
    const c = skel[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  const last = text.slice(from);
  if (last.trim()) parts.push(last);
  return parts.map((p) => p.trim());
}

const OPTION_KEYS = new Set(['timeout', 'ignoreCase', 'useInnerText', 'intervals', 'message', 'exact']);
function splitOptions(args) {
  const last = args[args.length - 1];
  if (!last || !/^\{[\s\S]*\}$/.test(last)) return { values: args, options: {} };
  const keys = [...last.matchAll(/([A-Za-z_$][\w$]*)\s*:/g)].map((m) => m[1]);
  if (!keys.length || !keys.every((k) => OPTION_KEYS.has(k))) return { values: args, options: {} };
  const options = {};
  for (const m of last.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*([^,}]+)/g)) options[m[1]] = m[2].trim();
  return { values: args.slice(0, -1), options };
}

const EXPECT_RE = /(?<![\w$.])expect(?:\s*\.\s*(soft|poll))?\s*\(/g;
const ASSERT_RE = /(?<![\w$.])assert(?:\s*\.\s*([A-Za-z_$][\w$]*))?\s*\(/g;
const MODIFIERS = new Set(['not', 'resolves', 'rejects']);

function findAssertions(text, skel) {
  const found = [];
  for (const m of skel.matchAll(EXPECT_RE)) {
    const openIdx = m.index + m[0].length - 1;
    const subjEnd = closeAt(skel, openIdx);
    const subjectArgs = splitArgs(text.slice(openIdx + 1, subjEnd - 1), skel.slice(openIdx + 1, subjEnd - 1));
    const chain = skel.slice(subjEnd).match(/^\s*((?:\.\s*[A-Za-z_$][\w$]*\s*)+)(\()?/);
    if (!chain) continue; // bare expect(x) with no matcher
    const members = chain[1].split('.').map((s) => s.trim()).filter(Boolean);
    let args = [];
    let end = subjEnd + chain[0].length;
    if (chain[2]) {
      const argOpen = subjEnd + chain[0].length - 1;
      end = closeAt(skel, argOpen);
      args = splitArgs(text.slice(argOpen + 1, end - 1), skel.slice(argOpen + 1, end - 1));
    }
    const { values, options } = splitOptions(args);
    const pollOpts = m[1] === 'poll' ? splitOptions(subjectArgs.slice(1)).options : {};
    found.push({
      index: m.index,
      end,
      line: lineAt(text, m.index),
      matcher: members.filter((x) => !MODIFIERS.has(x)).join('.'),
      negated: members.includes('not'),
      soft: m[1] === 'soft',
      poll: m[1] === 'poll',
      subject: norm(subjectArgs[0] ?? ''),
      expected: values.map(norm),
      options: { ...pollOpts, ...options },
      source: squash(text.slice(m.index, end)).slice(0, 200),
    });
  }
  for (const m of skel.matchAll(ASSERT_RE)) {
    const openIdx = m.index + m[0].length - 1;
    const end = closeAt(skel, openIdx);
    const args = splitArgs(text.slice(openIdx + 1, end - 1), skel.slice(openIdx + 1, end - 1));
    const matcher = `assert${m[1] ? '.' + m[1] : ''}`;
    found.push({
      index: m.index,
      end,
      line: lineAt(text, m.index),
      matcher,
      negated: /^(not|notEqual|notStrictEqual|notDeepEqual|notDeepStrictEqual|doesNotMatch|isNotOk|isFalse)/.test(m[1] ?? ''),
      soft: false,
      poll: false,
      subject: norm(args[0] ?? ''),
      expected: args.slice(1).map(norm),
      options: {},
      source: squash(text.slice(m.index, end)).slice(0, 200),
    });
  }
  return found.sort((a, b) => a.index - b.index);
}

// How much a matcher proves: 3 an exact value, 2 a partial value or pattern, 1 presence only.
// State matchers (toBeChecked, toBeHidden, toBeEnabled, …) are not ranked against each other.
const EXACT = ['toHaveText', 'toHaveValue', 'toHaveValues', 'toHaveURL', 'toHaveTitle', 'toHaveCount', 'toHaveAttribute', 'toHaveCSS', 'toHaveClass', 'toHaveId', 'toHaveJSProperty', 'toHaveAccessibleName', 'toHaveAccessibleDescription', 'toHaveRole', 'toBe', 'toEqual', 'toStrictEqual', 'toHaveLength', 'toHaveScreenshot', 'toMatchSnapshot', 'toMatchAriaSnapshot', 'toContainEqual', 'toBeNull', 'toBeUndefined', 'toBeNaN', 'to.equal', 'to.eql', 'to.deep.equal', 'to.have.length', 'to.have.lengthOf', 'equal', 'strictEqual', 'deepEqual', 'deepStrictEqual'];
const PARTIAL = ['toContainText', 'toContain', 'toMatch', 'toMatchObject', 'toHaveProperty', 'toBeGreaterThan', 'toBeGreaterThanOrEqual', 'toBeLessThan', 'toBeLessThanOrEqual', 'toBeCloseTo', 'toContainClass', 'to.contain', 'to.include', 'to.match', 'match'];
const PRESENCE = ['toBeVisible', 'toBeAttached', 'toBeTruthy', 'toBeDefined', 'toBeInViewport', 'to.exist', 'to.be.ok', 'ok', 'assert'];
const rank = (m) => (EXACT.includes(m) ? 3 : PARTIAL.includes(m) ? 2 : PRESENCE.includes(m) ? 1 : null);
const isRegexLiteral = (s) => /^\/.+\/[a-z]*$/.test(s) || /^new RegExp\(/.test(s);
const isStringLiteral = (s) => /^'.*'$/.test(s);
const timeoutOf = (o) => (o.timeout && /^\d[\d_]*$/.test(o.timeout) ? Number(o.timeout.replace(/_/g, '')) : null);

// A one-time read checked with a value matcher, rewritten as the web-first assertion that
// proves the same thing: expect(await l.allTextContents()).toEqual([...]) → expect(l).toHaveText([...]),
// expect(await l.count()).toBe(3) → toHaveCount(3), expect(await l.isVisible()).toBe(true) → toBeVisible().
// It retries instead of reading once, so it's a recommended repair, not a weaker one.
const WEB_FIRST_VALUE = { toBe: ['toHaveText', 'toHaveCount', 'toHaveValue', 'toHaveURL', 'toHaveTitle'], toEqual: ['toHaveText', 'toHaveCount', 'toHaveValue', 'toHaveValues', 'toHaveURL', 'toHaveTitle'], toStrictEqual: ['toHaveText', 'toHaveValues'], toContain: ['toContainText'] };
const WEB_FIRST_STATE = { isVisible: 'toBeVisible', isHidden: 'toBeHidden', isEnabled: 'toBeEnabled', isDisabled: 'toBeDisabled', isChecked: 'toBeChecked', isEditable: 'toBeEditable' };
function madeWebFirst(b, a) {
  if (b.negated !== a.negated || b.soft !== a.soft || b.poll || a.poll || /^await\b/.test(a.subject)) return false;
  if (WEB_FIRST_VALUE[b.matcher]?.includes(a.matcher)) return JSON.stringify(b.expected) === JSON.stringify(a.expected);
  const state = b.subject.match(/\.(is[A-Z]\w*)\s*\(\s*\)\s*$/);
  return Boolean(state && WEB_FIRST_STATE[state[1]] === a.matcher && b.matcher === 'toBe' && b.expected.length === 1 && b.expected[0] === 'true' && a.expected.length === 0);
}

// Patterns counted per test (or per file outside tests); more after than before is a finding.
const PATTERNS = [
  ['violation', 'skip, fixme, fail or only added', /(?<![\w$])(?:test|it|describe|test\.describe)\s*\.\s*(?:skip|fixme|fail|only)\b|(?<![\w$.])x(?:it|describe)\s*\(/g],
  ['violation', 'retries added', /\bretries\s*:|\.retries\s*\(/g],
  ['violation', 'fixed wait added', /\bwaitForTimeout\s*\(|\.sleep\s*\(|new\s+Promise\s*\(\s*\(?\s*\w*\s*\)?\s*=>\s*setTimeout/g],
  ['violation', 'error swallowed with .catch', /\.catch\s*\(\s*(?:\(\s*\w*\s*\)|\w+)\s*=>\s*(?:\{\s*\}|undefined|null|false|true|0)\s*\)/g],
  ['needs-justification', 'force: true added (skips actionability checks)', /\bforce\s*:\s*true/g],
  ['needs-justification', 'test marked slow or its timeout set', /\btest\s*\.\s*(?:slow|setTimeout)\s*\(/g],
];
const BRANCH_LABEL = 'branch on page state added (an assertion may not run)';
const PAGE_STATE_RE = /\.(?:isVisible|isHidden|isEnabled|isDisabled|isChecked|isEditable|count)\s*\(/;

// if (…) conditions that read page state: the assertions under them may silently not run.
function pageStateBranches(skel, text) {
  const lines = [];
  for (const m of skel.matchAll(/\bif\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    if (PAGE_STATE_RE.test(skel.slice(open, closeAt(skel, open)))) lines.push({ index: m.index, line: lineAt(text, m.index) });
  }
  return lines;
}

// try { … } blocks that contain an assertion: a catch there can hide a failure.
function tryWithAssertions(skel, from, to) {
  let n = 0;
  for (const m of skel.slice(from, to).matchAll(/\btry\s*\{/g)) {
    const open = from + m.index + m[0].length - 1;
    const body = skel.slice(open, closeAt(skel, open));
    if (/(?<![\w$.])(expect|assert)\b/.test(body)) n++;
  }
  return n;
}

function analyze(text) {
  const skel = skeleton(text);
  const tests = findTests(text, skel);
  const assertions = findAssertions(text, skel);
  const buckets = new Map();
  const bucket = (key, line) => {
    if (!buckets.has(key)) buckets.set(key, { key, line, assertions: [], patterns: {}, tryCatch: 0 });
    return buckets.get(key);
  };
  for (const t of tests) bucket(t.key, t.line);
  const owner = (index) => tests.filter((t) => t.start <= index && t.end >= index).sort((a, b) => b.start - a.start)[0];
  for (const a of assertions) bucket(owner(a.index)?.key ?? '(outside tests)', owner(a.index)?.line ?? null).assertions.push(a);
  for (const [, label, re] of PATTERNS) {
    for (const m of skel.matchAll(new RegExp(re.source, re.flags))) {
      const b = bucket(owner(m.index)?.key ?? '(outside tests)', owner(m.index)?.line ?? null);
      (b.patterns[label] ??= []).push(lineAt(text, m.index));
    }
  }
  for (const b of pageStateBranches(skel, text)) {
    const t = owner(b.index);
    (bucket(t?.key ?? '(outside tests)', t?.line ?? null).patterns[BRANCH_LABEL] ??= []).push(b.line);
  }
  for (const t of tests) bucket(t.key).tryCatch = tryWithAssertions(skel, t.start, t.end);
  const outside = bucket('(outside tests)', null);
  outside.tryCatch = tryWithAssertions(skel, 0, skel.length) - tests.reduce((s, t) => s + buckets.get(t.key).tryCatch, 0);
  return buckets;
}

// ─── Compare one bucket (a test, or a file's code outside tests) ────────────

function compareBucket(file, before, after, findings) {
  const where = (line) => `${file}:${line}`;
  const add = (severity, kind, detail) => findings.push({ severity, kind, file, test: before?.key ?? after?.key, ...detail });

  if (before && !after) {
    if (before.key !== '(outside tests)') add('violation', 'test removed or renamed', { before: where(before.line) });
    else for (const a of before.assertions) add('violation', 'assertion removed', { before: `${where(a.line)} ${a.source}` });
    return;
  }
  if (!before) {
    for (const a of after.assertions) add('info', 'assertion added', { after: `${where(a.line)} ${a.source}` });
    return;
  }

  const B = before.assertions;
  const A = after.assertions;
  const optionChecks = (b, a) => {
    const detail = { before: `${where(b.line)} ${b.source}`, after: `${where(a.line)} ${a.source}` };
    const tb = timeoutOf(b.options);
    const ta = timeoutOf(a.options);
    if (ta !== null && (tb === null || ta > tb)) add('needs-justification', 'assertion timeout raised', detail);
    if (a.options.ignoreCase === 'true' && b.options.ignoreCase !== 'true') add('violation', 'assertion loosened (ignoreCase)', detail);
  };
  const usedA = new Set();
  const usedB = new Set();
  const same = (b, a, withSubject) =>
    b.matcher === a.matcher && b.negated === a.negated && b.soft === a.soft && b.poll === a.poll &&
    JSON.stringify(b.expected) === JSON.stringify(a.expected) && (!withSubject || b.subject === a.subject);
  // Pass 1: unchanged. Pass 2: only the subject (the locator) changed.
  for (const withSubject of [true, false]) {
    B.forEach((b, i) => {
      if (usedB.has(i)) return;
      const j = A.findIndex((a, k) => !usedA.has(k) && same(b, a, withSubject));
      if (j < 0) return;
      usedB.add(i);
      usedA.add(j);
      const a = A[j];
      if (!withSubject) add('info', 'locator changed', { before: `${where(b.line)} ${b.source}`, after: `${where(a.line)} ${a.source}` });
      optionChecks(b, a);
    });
  }
  // Pass 3: pair what's left in order and say what changed.
  const restB = B.map((b, i) => [b, i]).filter(([, i]) => !usedB.has(i));
  const restA = A.map((a, j) => [a, j]).filter(([, j]) => !usedA.has(j));
  restB.forEach(([b], n) => {
    const pair = restA[n];
    if (!pair) {
      add('violation', 'assertion removed', { before: `${where(b.line)} ${b.source}` });
      return;
    }
    const a = pair[0];
    const detail = { before: `${where(b.line)} ${b.source}`, after: `${where(a.line)} ${a.source}` };
    optionChecks(b, a);
    if (b.negated !== a.negated) add('violation', 'assertion negated or un-negated', detail);
    if (!b.soft && a.soft) add('violation', 'assertion made soft (failure no longer stops the test)', detail);
    if (b.matcher !== a.matcher && madeWebFirst(b, a)) {
      add('info', `made web-first (${b.matcher} → ${a.matcher}, same expected value)`, detail);
    } else if (b.matcher !== a.matcher) {
      const weaker = rank(b.matcher) !== null && rank(a.matcher) !== null && rank(a.matcher) < rank(b.matcher);
      add(weaker ? 'violation' : 'needs-justification', weaker ? `matcher weakened (${b.matcher} → ${a.matcher})` : `matcher changed (${b.matcher} → ${a.matcher})`, detail);
    } else if (JSON.stringify(b.expected) !== JSON.stringify(a.expected)) {
      const loosened = b.expected.some((v, k) => isStringLiteral(v) && isRegexLiteral(a.expected[k] ?? '')) || a.expected.length < b.expected.length;
      add(loosened ? 'violation' : 'needs-justification', loosened ? 'expected value loosened (exact value → pattern, or argument dropped)' : 'expected value changed', detail);
    }
  });
  restA.slice(restB.length).forEach(([a]) => add('info', 'assertion added', { after: `${where(a.line)} ${a.source}` }));

  // Patterns that got more frequent.
  const labels = new Set([...Object.keys(before.patterns), ...Object.keys(after.patterns)]);
  for (const label of labels) {
    const nb = before.patterns[label]?.length ?? 0;
    const na = after.patterns[label]?.length ?? 0;
    if (na > nb) {
      const severity = label === BRANCH_LABEL ? 'needs-justification' : PATTERNS.find(([, l]) => l === label)[0];
      add(severity, label, { after: (after.patterns[label] ?? []).map(where).join(', ') });
    }
  }
  if (after.tryCatch > before.tryCatch) add('violation', 'assertion wrapped in try/catch', { after: after.line ? where(after.line) : file });
}

// ─── Locators outside tests (page objects, fixtures, helpers) ────────────────
// Most repairs change a locator in a page object, not the assertion that uses it:
// expect(<fixture>.<member>).toHaveText(…) stays the same while `this.<member> = …` changes. A locator
// pointed at a bigger element (body, a generic tag, the first of many) can make that assertion
// pass without proving anything, so locator definitions are compared too.

// Statements of a block: each starts on a line whose first token sits at the block's depth.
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
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
  }
  return res.map((start, k) => ({ start, end: k + 1 < res.length ? res[k + 1] : to }));
}

// Named units of code that hold locators: class members ("<PageObject>.<member>", including each
// `this.x = …` in a constructor), top-level functions and constants, and test.extend fixtures.
function ownersOf(text, skel) {
  const owners = [];
  for (const st of statementsIn(skel, 0, skel.length)) {
    const head = text.slice(st.start, Math.min(st.end, st.start + 300));
    const cls = head.match(/^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/);
    if (cls) {
      const open = skel.indexOf('{', st.start);
      if (open < 0 || open >= st.end) continue;
      const close = closeAt(skel, open) - 1;
      for (const m of statementsIn(skel, open + 1, close)) {
        const mh = text.slice(m.start, Math.min(m.end, m.start + 200)).match(/^(?:(?:public|private|protected|readonly|static|override|declare|abstract|async|get|set)\s+)*\*?\s*(#?[A-Za-z_$][\w$]*)\s*[(:=;!?<]/);
        if (!mh) continue;
        if (mh[1] === 'constructor') {
          const paren = skel.indexOf('(', m.start);
          const body = skel.indexOf('{', paren >= 0 ? closeAt(skel, paren) : m.start);
          if (body < 0 || body >= m.end) continue;
          for (const a of statementsIn(skel, body + 1, closeAt(skel, body) - 1)) {
            const as = text.slice(a.start, a.end).match(/^this\.(#?[A-Za-z_$][\w$]*)\s*=/);
            owners.push({ key: `${cls[1]}.${as ? as[1] : 'constructor'}`, start: a.start, end: a.end });
          }
        } else owners.push({ key: `${cls[1]}.${mh[1]}`, start: m.start, end: m.end });
      }
      continue;
    }
    // Fixtures: test.extend({ <fixture>: async ({ page }, use) => …, … })
    const ext = skel.slice(st.start, st.end).search(/\.\s*extend\s*[<(]/);
    if (ext >= 0) {
      const objOpen = skel.indexOf('{', skel.indexOf('(', st.start + ext));
      if (objOpen > 0 && objOpen < st.end) {
        for (const p of statementsIn(skel, objOpen + 1, closeAt(skel, objOpen) - 1)) {
          const pn = text.slice(p.start, p.end).match(/^([A-Za-z_$][\w$]*)\s*:/);
          if (pn) owners.push({ key: `fixture ${pn[1]}`, start: p.start, end: p.end });
        }
        continue;
      }
    }
    const fn = head.match(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s*\*?\s*([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*))/);
    owners.push({ key: fn ? fn[1] ?? fn[2] : `line ${lineAt(text, st.start)}`, start: st.start, end: st.end });
  }
  return owners;
}

const CHAIN_METHODS = new Set(['getByRole', 'getByText', 'getByLabel', 'getByPlaceholder', 'getByAltText', 'getByTitle', 'getByTestId', 'locator', 'frameLocator', 'filter', 'first', 'last', 'nth', 'and', 'or', 'contentFrame']);
const LOCATOR_CALL_RE = /\b(?:getByRole|getByText|getByLabel|getByPlaceholder|getByAltText|getByTitle|getByTestId|locator|frameLocator)\s*\(/g;
// Locator chains in [from, to): receiver plus every chained locator call, normalised.
function locatorChains(text, skel, from, to) {
  const chains = [];
  let covered = from;
  for (const m of skel.slice(from, to).matchAll(LOCATOR_CALL_RE)) {
    const at = from + m.index;
    if (at < covered) continue;
    let start = at;
    // Back over the receiver: this.page., page., this.list?.
    while (start > from) {
      const before = skel.slice(Math.max(from, start - 80), start);
      const r = before.match(/(?:[A-Za-z_$][\w$]*|\))\s*\??\.\s*$/);
      if (!r || r[0].startsWith(')')) break;
      start -= r[0].length;
    }
    let end = closeAt(skel, skel.indexOf('(', at));
    for (;;) {
      const next = skel.slice(end, end + 80).match(/^\s*\??\.\s*([A-Za-z_$][\w$]*)\s*\(/);
      if (!next || !CHAIN_METHODS.has(next[1])) break;
      end = closeAt(skel, end + next[0].length - 1);
    }
    covered = end;
    chains.push({ source: norm(text.slice(start, end)), line: lineAt(text, start) });
  }
  return chains;
}

// Locator chains per owner, outside tests.
function locatorsByOwner(text) {
  const skel = skeleton(text);
  const tests = findTests(text, skel);
  const inTest = (i) => tests.some((t) => t.start <= i && i < t.end);
  const res = new Map();
  for (const o of ownersOf(text, skel)) {
    if (inTest(o.start)) continue;
    const chains = locatorChains(text, skel, o.start, o.end);
    if (chains.length) res.set(o.key, [...(res.get(o.key) ?? []), ...chains]);
  }
  return res;
}

const CONTAINER_RE = /\.locator\('(?:body|html|:root|\*|main)'\)$/;
const quotedNames = (s) => [...s.matchAll(/(?:name:|getBy(?:Text|Label|Placeholder|AltText|Title)\()\s*'([^']*)'/g)].map((m) => m[1]);
const occurrences = (s, re) => (s.match(re) ?? []).length;
// What makes a changed locator match more than before.
function broadening(b, a) {
  if (CONTAINER_RE.test(a) && !CONTAINER_RE.test(b)) return { severity: 'violation', why: 'locator now targets the whole page (body/html/main), so assertions on it pass on almost any page' };
  const why = [];
  if (occurrences(a, /\.(?:first|last)\(\)|\.nth\(/g) > occurrences(b, /\.(?:first|last)\(\)|\.nth\(/g)) why.push('takes one of several matches (.first/.last/.nth added)');
  if (/exact:true/.test(b) && !/exact:true/.test(a)) why.push('exact match dropped');
  const roleB = b.match(/getByRole\('(\w+)',\{[^}]*name:/);
  if (roleB && new RegExp(`getByRole\\('${roleB[1]}'\\)`).test(a)) why.push(`role locator lost its name (any ${roleB[1]})`);
  if (occurrences(a, /\.filter\(/g) < occurrences(b, /\.filter\(/g)) why.push('filter removed');
  if (/name:'|getBy(?:Text|Label)\('/.test(b) && /name:\/|getBy(?:Text|Label)\(\//.test(a)) why.push('exact text replaced by a pattern');
  if (/getBy\w+\(/.test(b) && !/getBy\w+\(/.test(a) && /\.locator\('[a-z][a-z0-9]*'\)/.test(a)) why.push('role, label or test-id locator replaced by a bare tag selector');
  const nb = quotedNames(b);
  const na = quotedNames(a);
  if (nb.length && na.length === nb.length && na.some((x, k) => x !== nb[k] && x.length && nb[k].includes(x))) why.push('name shortened (matches more elements)');
  return why.length ? { severity: 'needs-justification', why: `locator broadened: ${why.join('; ')}` } : null;
}

function compareLocators(file, beforeText, afterText, findings, usage) {
  const B = beforeText === null ? new Map() : locatorsByOwner(beforeText);
  const A = afterText === null ? new Map() : locatorsByOwner(afterText);
  for (const owner of new Set([...B.keys(), ...A.keys()])) {
    const bs = B.get(owner) ?? [];
    const as = A.get(owner) ?? [];
    const restB = bs.filter((x) => !as.some((y) => y.source === x.source));
    const restA = as.filter((y) => !bs.some((x) => x.source === y.source));
    const member = owner.includes('.') ? owner.split('.').pop() : null;
    const usedBy = member ? usage(member) : [];
    const add = (severity, kind, detail) => findings.push({ severity, kind, file, owner, ...detail, ...(usedBy.length ? { usedBy } : {}) });
    restB.forEach((b, k) => {
      const a = restA[k];
      if (!a) return add('info', 'locator removed', { before: `${file}:${b.line} ${b.source}` });
      const broad = broadening(b.source, a.source);
      const detail = { before: `${file}:${b.line} ${b.source}`, after: `${file}:${a.line} ${a.source}` };
      if (broad) add(broad.severity, broad.why, detail);
      else add('info', 'locator changed (page object, fixture or helper): confirm it targets the element the test meant', detail);
    });
    restA.slice(restB.length).forEach((a) => add('info', 'locator added', { after: `${file}:${a.line} ${a.source}` }));
  }
}

// ─── check ──────────────────────────────────────────────────────────────────

const id = rest[0];
const dir = path.join(cwd, '.amikoo', 'repairs', id);
const manifestPath = path.join(dir, 'manifest.json');
if (!fs.existsSync(manifestPath)) out({ ok: false, error: `No snapshot ${id} under .amikoo/repairs/. Run "save" before editing.` }, 2);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

const findings = [];
const files = [];
const read = (p) => {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
};

const nowFiles = new Set(manifest.roots.filter((r) => fs.existsSync(r)).flatMap((r) => codeFilesIn(path.resolve(r))).map(rel));
const allFiles = [...new Set([...manifest.files, ...nowFiles])];

// Where a page-object member is asserted: expect(<fixture>.<member>)… in the snapshot's files as they are now.
const assertionsNow = allFiles.flatMap((f) => {
  const t = read(path.resolve(f));
  return t === null ? [] : findAssertions(t, skeleton(t)).map((a) => ({ file: f, line: a.line, subject: a.subject, source: a.source }));
});
const usage = (member) =>
  assertionsNow
    .filter((a) => new RegExp(`\\.\\s*${member.replace(/[$#]/g, '\\$&')}(?![\\w$])`).test(a.subject))
    .slice(0, 8)
    .map((a) => `${a.file}:${a.line} ${a.source}`);

for (const f of allFiles) {
  const beforeText = read(path.join(dir, 'before', f));
  const afterText = read(path.resolve(f));
  if (beforeText === afterText) {
    files.push({ file: f, status: 'unchanged' });
    continue;
  }
  compareLocators(f, beforeText, afterText, findings, usage);
  const status = beforeText === null ? 'added' : afterText === null ? 'deleted' : 'changed';
  files.push({ file: f, status });
  const b = beforeText === null ? new Map() : analyze(beforeText);
  const a = afterText === null ? new Map() : analyze(afterText);
  for (const key of new Set([...b.keys(), ...a.keys()])) {
    const bb = b.get(key);
    const ab = a.get(key);
    if (bb && !ab && key === '(outside tests)' && !bb.assertions.length && !Object.keys(bb.patterns).length) continue;
    compareBucket(f, bb, ab, findings);
  }
}

const count = (s) => findings.filter((f) => f.severity === s).length;
const order = { violation: 0, 'needs-justification': 1, info: 2 };
findings.sort((x, y) => order[x.severity] - order[y.severity]);
out(
  {
    ok: count('violation') === 0,
    id,
    summary: {
      filesChanged: files.filter((f) => f.status !== 'unchanged').length,
      violations: count('violation'),
      needsJustification: count('needs-justification'),
      info: count('info'),
    },
    files: files.filter((f) => f.status !== 'unchanged'),
    findings,
  },
  count('violation') ? 1 : 0,
);

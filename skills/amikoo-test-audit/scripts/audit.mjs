#!/usr/bin/env node
// Static audit of a project's test code: testing anti-patterns and weak assertions.
// Run from the project root.
//
//   node audit.mjs [path...] [--report <playwright-report.json>] [--out <file>]
//
// Scans Playwright tests (and Vitest, Jest or Mocha tests) under the given paths
// (default: the project), plus the page objects, fixtures and helpers they import.
// Cypress specs are skipped. It also checks the Playwright config for settings that hide
// failures, and with --report reads a Playwright JSON report (for example the one in an
// amikoo-run-tests run folder) for tests that passed only on retry, expected failures and
// runtime skips. Read-only: it never runs or edits a test.
//
// Writes every finding (rule, severity, file, line, test, code) to
// .amikoo/audit/audit-<stamp>.json and prints a summary as one JSON object.
// Rules, severities and fixes: ../references/rules.md.
//
// Silence a finding the team has accepted with a comment on the same line or the line
// above:  // amikoo-audit-ignore fixed-wait: waits for the CSS transition (#123)
// (no rule id = every rule on that line). Silenced findings are counted, not hidden.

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
const VALUED = new Set(['--out', '--report']);
const optArg = (f) => {
  const i = argv.indexOf(f);
  return i >= 0 ? argv[i + 1] ?? null : null;
};
const outArg = optArg('--out');
const reportArg = optArg('--report');
const targets = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && VALUED.has(argv[i - 1])));
const cwd = process.cwd();
const rel = (p) => path.relative(cwd, p).split(path.sep).join('/') || '.';

function out(obj, code = 0) {
  writeStdout(JSON.stringify(obj, null, 2) + '\n');
  process.exit(code);
}

const roots = (targets.length ? targets : ['.']).map((t) => path.resolve(t));
const missing = roots.filter((r) => !fs.existsSync(r));
if (missing.length) out({ ok: false, error: `Not found: ${missing.map(rel).join(', ')}` }, 2);

// ─── Files ──────────────────────────────────────────────────────────────────

const CODE_RE = /\.(c|m)?[jt]sx?$/;
const TEST_NAME_RE = /\.(spec|test)\.(c|m)?[jt]sx?$/;
const SKIP_DIRS = new Set(['node_modules', '.git', '.amikoo', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', 'playwright-report', 'test-results', 'cypress', 'vendor', 'storybook-static']);

// A path given on the command line is followed even when it is a symlink. Inside a folder,
// symlinked entries are skipped, as the plugin's other scripts do: a symlinked node_modules would
// be scanned, and a link to a parent folder would scan the same files again at every level.
function walk(p, found = []) {
  let st;
  try {
    st = fs.statSync(p);
  } catch {
    return found;
  }
  if (st.isFile()) {
    if (CODE_RE.test(p) && !p.endsWith('.d.ts')) found.push(p);
    return found;
  }
  if (!st.isDirectory()) return found;
  let entries = [];
  try {
    entries = fs.readdirSync(p, { withFileTypes: true });
  } catch (err) {
    out({ ok: false, error: `Cannot list ${rel(p)}: ${err.code ?? err.message}` }, 2);
  }
  for (const e of entries) {
    const full = path.join(p, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(full, found);
    } else if (e.isFile() && CODE_RE.test(e.name) && !e.name.endsWith('.d.ts')) found.push(full);
  }
  return found;
}

const texts = new Map();
const textOf = (f) => {
  if (!texts.has(f)) {
    let t = '';
    try {
      t = fs.readFileSync(f, 'utf8');
    } catch {
      /* unreadable */
    }
    texts.set(f, t);
  }
  return texts.get(f);
};

// ─── Parsing helpers ────────────────────────────────────────────────────────
// The skeleton blanks comments and string contents (newlines kept), so bracket matching
// and pattern searches only see code. Regex literals aren't recognised.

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

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}
function lineOf(starts, index) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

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

const squash = (s) => s.replace(/\s+/g, ' ').trim();

// ─── Tests and assertions ───────────────────────────────────────────────────

const CALL_RE = /(?<![\w.$])((?:test\.describe|describe|context|suite|xdescribe|fdescribe|it|xit|fit|specify|test)(?:\.(?:only|skip|fixme|fail|serial|parallel))*)\s*\(\s*(['"`])/g;

function findTests(text, skel, starts) {
  const blocks = [];
  for (const m of text.matchAll(CALL_RE)) {
    if (skel[m.index] !== text[m.index]) continue;
    let title = '';
    for (let i = m.index + m[0].length; i < text.length && text[i] !== m[2]; i++) title += text[i] === '\\' ? text[++i] : text[i];
    const openIdx = text.indexOf('(', m.index + m[1].length);
    blocks.push({
      kind: /describe|context|suite/.test(m[1]) ? 'describe' : 'test',
      name: m[1],
      title: title.replace(/\s+/g, ' ').trim(),
      start: m.index,
      end: closeAt(skel, openIdx),
      line: lineOf(starts, m.index),
    });
  }
  const describes = blocks.filter((b) => b.kind === 'describe');
  return blocks
    .filter((b) => b.kind === 'test')
    .map((t) => {
      const parents = describes.filter((d) => d.start < t.start && d.end >= t.end).sort((a, b) => a.start - b.start);
      return {
        ...t,
        titlePath: [...parents.map((d) => d.title), t.title].join(' › '),
        skipped: [t, ...parents].some((b) => /^x|\.(skip|fixme)\b/.test(b.name)),
      };
    });
}

const EXPECT_RE = /(?<![\w$.])expect(?:\s*\.\s*(soft|poll))?\s*\(/g;
const ASSERT_RE = /(?<![\w$.])assert(?:\s*\.\s*([A-Za-z_$][\w$]*))?\s*\(/g;
const MODIFIERS = new Set(['not', 'resolves', 'rejects']);

function findAssertions(text, skel, starts) {
  const found = [];
  for (const m of skel.matchAll(EXPECT_RE)) {
    const openIdx = m.index + m[0].length - 1;
    const subjEnd = closeAt(skel, openIdx);
    const subjArgs = splitArgs(text.slice(openIdx + 1, subjEnd - 1), skel.slice(openIdx + 1, subjEnd - 1));
    const chain = skel.slice(subjEnd).match(/^\s*((?:\.\s*[A-Za-z_$][\w$]*\s*)+)(\()?/);
    if (!chain) continue;
    const members = chain[1].split('.').map((s) => s.trim()).filter(Boolean);
    let args = [];
    let end = subjEnd + chain[0].length;
    if (chain[2]) {
      const argOpen = subjEnd + chain[0].length - 1;
      end = closeAt(skel, argOpen);
      args = splitArgs(text.slice(argOpen + 1, end - 1), skel.slice(argOpen + 1, end - 1));
    }
    found.push({
      index: m.index,
      end,
      line: lineOf(starts, m.index),
      matcher: members.filter((x) => !MODIFIERS.has(x)).join('.'),
      negated: members.includes('not'),
      async: members.includes('resolves') || members.includes('rejects') || m[1] === 'poll',
      soft: m[1] === 'soft',
      poll: m[1] === 'poll',
      subject: squash(subjArgs[0] ?? ''),
      expected: args.map(squash),
    });
  }
  for (const m of skel.matchAll(ASSERT_RE)) {
    const openIdx = m.index + m[0].length - 1;
    const end = closeAt(skel, openIdx);
    const args = splitArgs(text.slice(openIdx + 1, end - 1), skel.slice(openIdx + 1, end - 1));
    found.push({
      index: m.index,
      end,
      line: lineOf(starts, m.index),
      matcher: `assert${m[1] ? '.' + m[1] : ''}`,
      negated: /^(not|isNot|isFalse|doesNot)/.test(m[1] ?? ''),
      async: /^(rejects|doesNotReject)$/.test(m[1] ?? ''),
      soft: false,
      poll: false,
      subject: squash(args[0] ?? ''),
      expected: args.slice(1).map(squash),
    });
  }
  return found.sort((a, b) => a.index - b.index);
}

// Playwright's web-first matchers return a promise: without await they check nothing.
const ASYNC_MATCHERS = new Set(['toBeAttached', 'toBeChecked', 'toBeDisabled', 'toBeEditable', 'toBeEmpty', 'toBeEnabled', 'toBeFocused', 'toBeHidden', 'toBeInViewport', 'toBeVisible', 'toContainText', 'toContainClass', 'toHaveAccessibleDescription', 'toHaveAccessibleErrorMessage', 'toHaveAccessibleName', 'toHaveAttribute', 'toHaveClass', 'toHaveCount', 'toHaveCSS', 'toHaveId', 'toHaveJSProperty', 'toHaveRole', 'toHaveScreenshot', 'toHaveText', 'toHaveValue', 'toHaveValues', 'toHaveTitle', 'toHaveURL', 'toMatchAriaSnapshot', 'toBeOK', 'toPass']);
const PRESENCE = new Set(['toBeVisible', 'toBeAttached', 'toBeTruthy', 'toBeDefined', 'toBeInViewport', 'toBeOK', 'assert', 'assert.ok', 'assert.exists', 'assert.isOk']);
const VAGUE = new Set(['toBeTruthy', 'toBeFalsy', 'toBeDefined', 'assert', 'assert.ok', 'assert.isOk', 'assert.exists']);
const NON_RETRYING = {
  textContent: 'toHaveText', innerText: 'toHaveText', innerHTML: 'toHaveText', allTextContents: 'toHaveText', allInnerTexts: 'toHaveText',
  inputValue: 'toHaveValue', isVisible: 'toBeVisible', isHidden: 'toBeHidden', isEnabled: 'toBeEnabled', isDisabled: 'toBeDisabled',
  isChecked: 'toBeChecked', isEditable: 'toBeEditable', count: 'toHaveCount', getAttribute: 'toHaveAttribute', title: 'toHaveTitle', url: 'toHaveURL',
};
const LOCATOR_SUBJECT = /^(?:this\.)?page$|^(?:this\.)?\w*(?:page|Page)\b.*\.(?:locator|getBy\w+|frameLocator|first|last|nth|filter|and|or)\(.*\)$|^(?:this\.)?\w+\.(?:locator|getBy\w+)\(.*\)$/;
const LITERAL = /^(?:-?\d[\d_.]*|true|false|null|undefined|'[^']*'|"[^"]*")$/;
const MATCH_ALL = /^(?:''|""|``|\/\.\*\/[a-z]*|\/\^?\.\*\$?\/[a-z]*|\/\[\\s\\S\]\*\/[a-z]*)$/;
const COMPARISON = /===|!==|==|!=|\s[<>]=?\s|\.(?:includes|startsWith|endsWith|test|some|every|has)\(/;
// A visibility check on an element found by its text or accessible name also checks content.
const CONTENT_LOCATOR = /getByText\(|getByRole\([^)]*\bname\s*:|hasText\s*:|getByLabel\(|getByTitle\(|getByAltText\(|getByPlaceholder\(|text=|:has-text\(/;
const STATUS_SUBJECT = /(?:\.|\b)(?:status|statusCode|statusText|ok)(?:\(\))?$/;

// ─── Rules ──────────────────────────────────────────────────────────────────

const RULES = {
  // anti-patterns
  'focused-test': ['anti-pattern', 'high', 'test.only / describe.only: CI runs only these tests and the rest are silently skipped'],
  'debug-leftover': ['anti-pattern', 'high', 'page.pause() or debugger left in: the run hangs or stops in CI'],
  'hardcoded-secret': ['anti-pattern', 'high', 'credential written in the test code; read it from an environment variable'],
  'fixed-wait': ['anti-pattern', 'medium', 'fixed wait: slow when the app is fast, flaky when it is slow; wait for a condition'],
  'skipped-test': ['anti-pattern', 'medium', 'test skipped unconditionally: it reports as skipped and proves nothing'],
  'force-action': ['anti-pattern', 'medium', 'force: true skips actionability checks, so the test can click what a user cannot'],
  'legacy-api': ['anti-pattern', 'medium', 'selector-string page API or ElementHandle: no locator auto-waiting or strictness'],
  'shared-page': ['anti-pattern', 'medium', 'page or context created in beforeAll and shared by tests: state leaks between them'],
  'xpath-selector': ['anti-pattern', 'medium', 'XPath selector: tied to DOM structure, breaks on layout changes'],
  'brittle-css': ['anti-pattern', 'medium', 'CSS tied to DOM position or generated class names'],
  'css-selector': ['anti-pattern', 'low', 'CSS selector where a role, label, text or test id locator would do'],
  'positional-locator': ['anti-pattern', 'low', '.first(), .last() or .nth() can pick the wrong element when the page changes'],
  'serial-mode': ['anti-pattern', 'low', 'serial mode: tests depend on each other’s order and state'],
  networkidle: ['anti-pattern', 'low', "'networkidle' is discouraged: slow and unreliable; wait for what the user sees"],
  'hardcoded-url': ['anti-pattern', 'low', 'absolute URL in goto: ties the test to one environment; use baseURL'],
  // masked failures: the test or the run reports a pass while something failed
  'assertion-in-try-catch': ['masked-failure', 'high', 'assertion inside try/catch whose catch does not rethrow: its failure is swallowed'],
  'swallowed-error': ['masked-failure', 'high', '.catch(() => …) on an assertion or action swallows its failure: a failing step looks like a pass'],
  'config-update-snapshots': ['masked-failure', 'high', 'updateSnapshots set in the config: screenshot assertions rewrite their baseline instead of failing'],
  'config-ignore-snapshots': ['masked-failure', 'high', 'ignoreSnapshots set in the config: screenshot assertions are not checked'],
  'expected-failure': ['masked-failure', 'medium', 'test.fail(): the suite stays green while this behavior is broken; fix it, or track the known bug outside the suite'],
  'early-return': ['masked-failure', 'medium', 'early return before the assertions: when the condition holds, the test passes without checking anything'],
  'skip-on-page-state': ['masked-failure', 'medium', 'test.skip decided by page or data state: when the app breaks, the test skips instead of failing'],
  'conditional-assertion': ['masked-failure', 'medium', 'assertion under a branch on page state: it may silently not run'],
  'tolerated-error': ['masked-failure', 'medium', '.catch(() => …) on a wait or query: a stuck or missing element goes unnoticed; make the condition explicit'],
  'config-retries': ['masked-failure', 'medium', 'retries in the config: a test that fails and then passes on retry is reported as flaky, and the run still passes'],
  'passed-on-retry': ['masked-failure', 'medium', 'failed, then passed on a retry: the run counts it as passed'],
  'expected-failure-ran': ['masked-failure', 'medium', 'failed as expected (test.fail): counted green while the behavior is broken'],
  'retries-in-code': ['masked-failure', 'low', 'retries set in test code can hide flaky tests'],
  'config-forbid-only': ['masked-failure', 'low', 'forbidOnly is not set: a test.only left in the code silently narrows a CI run; set forbidOnly: !!process.env.CI'],
  'config-test-ignore': ['masked-failure', 'low', 'tests excluded in the config (testIgnore / grepInvert): check the exclusion is deliberate'],
  'skipped-at-runtime': ['masked-failure', 'low', 'skipped when the suite ran'],
  // weak assertions
  'no-assertions': ['weak-assertion', 'high', 'test has no assertion: it passes as long as nothing throws'],
  'always-passes': ['weak-assertion', 'high', 'assertion that cannot fail'],
  'missing-await': ['weak-assertion', 'high', 'async assertion not awaited: it checks nothing'],
  'non-retrying-assertion': ['weak-assertion', 'medium', 'reads a value once and asserts it: races the page; use a web-first matcher'],
  'boolean-assertion': ['weak-assertion', 'medium', 'comparison wrapped in toBe(true)/toBeTruthy: on failure it says only "expected true"'],
  'presence-only': ['weak-assertion', 'medium', 'every assertion only checks that something exists or is visible, not the outcome'],
  'negative-only': ['weak-assertion', 'medium', 'every assertion is negative: the test also passes on a blank or error page'],
  'status-only': ['weak-assertion', 'medium', 'only the response status is asserted, not what the response says or changes'],
  'assertion-in-loop': ['weak-assertion', 'medium', 'assertions inside a loop over page items with no count check: an empty list means no assertion runs'],
  'config-loose-screenshot': ['weak-assertion', 'medium', 'screenshot tolerance set high in the config: visible changes pass'],
  'vague-matcher': ['weak-assertion', 'low', 'toBeTruthy/toBeDefined accept almost any value; assert the expected value'],
  'loose-count': ['weak-assertion', 'low', 'count only checked to be non-zero; assert the expected number'],
};

// ─── Scope: test files, plus what they import ───────────────────────────────

const skels = new Map();
const skelOf = (f) => {
  if (!skels.has(f)) skels.set(f, skeleton(textOf(f)));
  return skels.get(f);
};
// Names '@playwright/test' in code, not in a comment or string. The skeleton keeps a string's
// quotes and blanks the rest, so the opening quote survives only when the string is code.
const importsPlaywright = (f) => [...textOf(f).matchAll(/['"`]@playwright\/test['"`]/g)].some((m) => skelOf(f)[m.index] === m[0][0]);

const all = [...new Set(roots.flatMap((r) => walk(r)))].filter((f) => !/\.cy\.(c|m)?[jt]sx?$/.test(f));
// Code only: a Playwright test that mentions cy.* in a comment or string (a migrated test noting
// its source, say) is still a test. A file that imports @playwright/test is never Cypress.
const isTestFile = (f) => {
  const skel = skelOf(f);
  const pw = importsPlaywright(f);
  if (!pw && /(?<![\w.$])cy\.\w+\(/.test(skel)) return false; // Cypress
  if (TEST_NAME_RE.test(f)) return true;
  return pw && /(?<![\w.$])test(?:\.\w+)*\s*\(\s*['"`]/.test(skel);
};
const testFiles = all.filter(isTestFile);

function importsOf(file) {
  const t = textOf(file);
  const specs = [...t.matchAll(/(?:from\s+|require\(\s*|import\(\s*)['"`](\.{1,2}\/[^'"`]+)['"`]/g)].map((m) => m[1]);
  const res = [];
  for (const s of specs) {
    const base = path.resolve(path.dirname(file), s);
    const candidates = [base, base.replace(/\.js$/, '.ts'), ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].map((e) => base + e), path.join(base, 'index.ts'), path.join(base, 'index.js')];
    const hit = candidates.find((c) => CODE_RE.test(c) && fs.existsSync(c) && fs.statSync(c).isFile());
    if (hit && !hit.includes(`${path.sep}node_modules${path.sep}`)) res.push(hit);
  }
  return res;
}

const scope = new Set(testFiles);
const queue = [...testFiles];
while (queue.length) {
  for (const g of importsOf(queue.pop())) {
    if (!scope.has(g) && !g.endsWith('.d.ts') && !/playwright\.config\./.test(g)) {
      scope.add(g);
      queue.push(g);
    }
  }
}
if (!scope.size) out({ ok: false, error: `No test files found under ${roots.map(rel).join(', ')}.` }, 1);

// A file is Playwright code if it, or anything it imports, imports @playwright/test.
const pwMemo = new Map();
function isPlaywright(f, seen = new Set()) {
  if (pwMemo.has(f)) return pwMemo.get(f);
  if (seen.has(f)) return false;
  seen.add(f);
  const r = importsPlaywright(f) || importsOf(f).some((g) => isPlaywright(g, seen));
  pwMemo.set(f, r);
  return r;
}

// Start of the statement that ends at `index`: walk back over balanced brackets, so an options
// object (.click({ timeout: 1000 })) or a callback inside the chain doesn't end it early. Stops at
// a ';', an unmatched '(' or '{', or a line break that isn't inside the chain.
function statementStart(skel, index) {
  let depth = 0;
  for (let i = index - 1; i >= 0; i--) {
    const c = skel[i];
    if (c === ')' || c === ']' || c === '}') depth++;
    else if (c === '(' || c === '[' || c === '{') {
      if (depth === 0) return i + 1;
      depth--;
    } else if (depth === 0 && c === ';') return i + 1;
    else if (depth === 0 && c === '\n') {
      const next = skel.slice(i + 1).match(/^\s*(\S)/)?.[1];
      const prev = skel.slice(0, i).match(/(\S)\s*$/)?.[1];
      if (next !== '.' && next !== '?' && !/[(,.=+\-*/?:&|!]/.test(prev ?? '')) return i + 1;
    }
  }
  return 0;
}

// Helpers whose body asserts: a test that calls one is not "without assertions".
const assertingHelpers = new Set();
const helperAssertions = new Map(); // helper name -> the assertions in its body
const helperBodies = new Map();
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'test', 'it', 'describe', 'expect', 'constructor', 'async', 'await', 'step']);
for (const f of scope) {
  const text = textOf(f);
  const skel = skeleton(text);
  const defs = [
    ...skel.matchAll(/(?<![\w$.])(?:async\s+)?(?:function\s*\*?\s*)?([A-Za-z_$][\w$]*)\s*\([^()]*\)\s*(?::\s*[^{;=]+)?\{/g),
    ...skel.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*[:=]\s*(?:async\s*)?(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*(?::\s*[^=;{]+)?=>\s*\{/g),
  ];
  let fileAssertions = null;
  for (const m of defs) {
    if (KEYWORDS.has(m[1])) continue;
    const open = m.index + m[0].length - 1;
    const close = closeAt(skel, open);
    if (!/(?<![\w$.])(?:expect|assert)\b/.test(skel.slice(open, close))) continue;
    assertingHelpers.add(m[1]);
    fileAssertions ??= findAssertions(text, skel, lineStarts(text));
    const mine = fileAssertions.filter((a) => a.index > open && a.index < close);
    helperAssertions.set(m[1], [...(helperAssertions.get(m[1]) ?? []), ...mine]);
    helperBodies.set(m[1], skel.slice(open, close));
  }
}
// The assertions a test makes through the helpers it calls (and the helpers they call).
function assertionsThroughHelpers(body, depth = 0, seen = new Set()) {
  const res = [];
  for (const name of assertingHelpers) {
    if (seen.has(name) || !new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}\\s*\\(`).test(body)) continue;
    seen.add(name);
    res.push(...(helperAssertions.get(name) ?? []).map((a) => ({ ...a, helper: name })));
    if (depth < 2) res.push(...assertionsThroughHelpers(helperBodies.get(name) ?? '', depth + 1, seen));
  }
  return res;
}
const helperCallRe = assertingHelpers.size ? new RegExp(`(?<![\\w$])(?:${[...assertingHelpers].map((n) => n.replace(/\$/g, '\\$')).join('|')})\\s*\\(`) : null;

// ─── Analyse ────────────────────────────────────────────────────────────────

const findings = [];
const allTests = []; // { file, titlePath, line, skipped, assertions, usesHelper }
let testCount = 0;
let assertionCount = 0;
let fixedWaitMs = 0;

// Only the secret value is masked: the string after a secret-named key, or typed into a password field.
const maskSecrets = (line) =>
  line
    .replace(/(\b(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key)\w*['"]?\s*[:=]\s*)(['"`])(?:\\.|(?!\2).)*\2/gi, "$1'***'")
    .replace(/(pass(?:word|wd)?[^\n]*?\.\s*(?:fill|type|pressSequentially)\s*\(\s*)(['"`])(?:\\.|(?!\2).)*\2/gi, "$1'***'");

for (const file of [...scope].sort()) {
  const text = textOf(file);
  const skel = skeleton(text);
  const starts = lineStarts(text);
  const lines = text.split('\n');
  const pw = isPlaywright(file);
  const tests = findTests(text, skel, starts);
  const assertions = findAssertions(text, skel, starts);
  testCount += tests.length;
  assertionCount += assertions.length;
  const owner = (index) => tests.filter((t) => t.start <= index && t.end >= index).sort((a, b) => b.start - a.start)[0];
  const seen = new Set();

  const add = (rule, index, message) => {
    const line = lineOf(starts, index);
    const key = `${rule}:${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    const [category, severity, defaultMessage] = RULES[rule];
    const ignore = [lines[line - 1], lines[line - 2] ?? ''].map((l) => l.match(/amikoo-audit-ignore\b([^\n]*)/)).find(Boolean);
    const ids = ignore ? (ignore[1].match(/[a-z]+(?:-[a-z]+)*/g) ?? []).filter((w) => RULES[w]) : [];
    findings.push({
      rule,
      category,
      severity,
      file: rel(file),
      line,
      test: owner(index)?.titlePath,
      message: message ?? defaultMessage,
      code: maskSecrets(squash(lines[line - 1] ?? '')).slice(0, 160),
      ...(ignore && (!ids.length || ids.includes(rule)) ? { suppressed: true } : {}),
    });
  };
  // Pattern on the skeleton (code only).
  const onCode = (rule, re, msg) => {
    for (const m of skel.matchAll(re)) add(rule, m.index, typeof msg === 'function' ? msg(m) : msg);
  };
  // Pattern that needs string contents, but must start in code.
  const onText = (rule, re, msg) => {
    for (const m of text.matchAll(re)) if (skel[m.index] === text[m.index]) add(rule, m.index, typeof msg === 'function' ? msg(m) : msg);
  };

  // Anti-patterns, any framework
  onCode('focused-test', /(?<![\w$.])(?:test|it|describe|context|test\.describe|test\.describe\.serial|test\.describe\.parallel)\s*\.\s*only\s*\(|(?<![\w$.])f(?:it|describe)\s*\(/g);
  onText('skipped-test', /(?<![\w$.])(?:test|it|describe|context|test\.describe)\s*\.\s*(?:skip|fixme)\s*\(\s*(?:['"`]|\))|(?<![\w$.])x(?:it|describe|context)\s*\(/g);
  onCode('debug-leftover', /\bpage\s*\.\s*pause\s*\(|(?<![\w$.])debugger\s*;/g);
  // .catch(() => <nothing>): high when the statement asserts or acts, medium for waits and queries.
  for (const m of skel.matchAll(/\.catch\s*\(\s*(?:\(\s*\w*\s*\)|\w+)\s*=>\s*(?:\{\s*\}|undefined|null|false|true|0)\s*\)/g)) {
    const stmt = skel.slice(statementStart(skel, m.index), m.index);
    const acts = /(?<![\w$.])(?:expect|assert)\b|\.\s*(?:click|dblclick|fill|type|pressSequentially|press|check|uncheck|selectOption|setInputFiles|hover|tap|dragTo|goto|submit)\s*\(/.test(stmt);
    add(acts ? 'swallowed-error' : 'tolerated-error', m.index);
  }
  onCode('retries-in-code', /describe\s*\.\s*configure\s*\(\s*\{[^}]*\bretries\b|this\s*\.\s*retries\s*\(|jest\s*\.\s*retryTimes\s*\(/g);
  for (const m of skel.matchAll(/\.waitForTimeout\s*\(|new\s+Promise\s*\(\s*\(?\s*\w+\s*\)?\s*=>\s*setTimeout\s*\(|(?<![\w$.])(?:sleep|delay)\s*\(\s*\d/g)) {
    // Literal durations only: 3000, 3_000 or 3 * 1000.
    const ms = text.slice(m.index, m.index + 120).match(/(?:waitForTimeout\s*\(\s*|setTimeout\s*\(\s*\w+\s*,\s*|(?:sleep|delay)\s*\(\s*)([\d_.]+)(?:\s*\*\s*([\d_.]+))?\s*[,)]/);
    const value = ms ? Number(ms[1].replace(/_/g, '')) * (ms[2] ? Number(ms[2].replace(/_/g, '')) : 1) : null;
    if (value) fixedWaitMs += value;
    add('fixed-wait', m.index, value ? `fixed wait of ${value} ms: slow when the app is fast, flaky when it is slow; wait for a condition` : undefined);
  }
  // try { …assertion… } catch { …no rethrow… }
  for (const m of skel.matchAll(/\btry\s*\{/g)) {
    const open = m.index + m[0].length - 1;
    const close = closeAt(skel, open);
    if (!/(?<![\w$.])(?:expect|assert)\b/.test(skel.slice(open, close))) continue;
    const c = skel.slice(close).match(/^\s*catch\s*(?:\([^)]*\))?\s*\{/);
    if (!c) continue;
    const cOpen = close + c[0].length - 1;
    if (!/\bthrow\b/.test(skel.slice(cOpen, closeAt(skel, cOpen)))) add('assertion-in-try-catch', m.index);
  }
  // if (…page state…) { …assertion… }
  for (const m of skel.matchAll(/\bif\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const close = closeAt(skel, open);
    if (!/\.(?:isVisible|isHidden|isEnabled|isDisabled|isChecked|isEditable|count|textContent|innerText|getAttribute)\s*\(/.test(skel.slice(open, close))) continue;
    const rest = skel.slice(close);
    const body = /^\s*\{/.test(rest) ? skel.slice(close, closeAt(skel, close + rest.indexOf('{'))) : rest.split(/[;\n]/)[0];
    if (/(?<![\w$.])(?:expect|assert)\b/.test(body)) add('conditional-assertion', m.index);
  }
  // test.fail: an expected failure keeps the suite green.
  onCode('expected-failure', /(?<![\w$.])test\s*\.\s*fail\s*\(/g);
  // test.skip(…) / test.fixme(…) decided at runtime by page or data state (environment checks
  // such as browserName or process.env are fine).
  for (const m of skel.matchAll(/(?<![\w$.])test\s*\.\s*(?:skip|fixme)\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const args = skel.slice(open, closeAt(skel, open));
    // test.skip('title', fn) declares a skipped test (skipped-test covers it): its body isn't a condition.
    if (/^\(\s*['"`]/.test(args)) continue;
    if (/\bawait\b|\.(?:isVisible|isHidden|isEnabled|isChecked|count|textContent|innerText|inputValue|getAttribute|ok|status|json)\s*\(/.test(args)) add('skip-on-page-state', m.index);
  }
  // Hard-coded credentials (values never printed)
  onText('hardcoded-secret', /\b(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key)\w*['"]?\s*[:=]\s*(['"`])(?!\s*\1)[^'"`\n$]{4,}\1/gi);
  // A password typed into a password field, unless the test is about a wrong credential
  // ("shows an error for a wrong password"): there the literal is deliberately not a secret.
  const WRONG_CREDENTIAL = /\b(?:wrong|invalid|incorrect|bad|mismatch(?:ed)?|unknown|expired|rejects?)\b/i;
  for (const m of text.matchAll(/\b(?:locator|getByLabel|getByPlaceholder|getByRole|getByTestId|fill|type)\s*\(\s*['"`][^'"`\n]*pass(?:word|wd)?[^)\n]*\)\s*\.\s*(?:fill|type|pressSequentially)\s*\(\s*['"`][^'"`\n$]+['"`]/gi)) {
    if (skel[m.index] !== text[m.index]) continue;
    if (WRONG_CREDENTIAL.test(owner(m.index)?.titlePath ?? '')) continue;
    add('hardcoded-secret', m.index);
  }

  if (pw) {
    onCode('force-action', /\bforce\s*:\s*true\b/g);
    onText('legacy-api', /\bpage\s*\.\s*(?:click|dblclick|fill|type|check|uncheck|hover|tap|press|selectOption|setInputFiles|focus|textContent|innerText|inputValue|getAttribute|isVisible|isHidden|isEnabled|isChecked|waitForSelector|\$\$?|\$\$?eval)\s*\(\s*['"`]/g);
    onCode('legacy-api', /\.\s*(?:elementHandle|elementHandles)\s*\(/g);
    for (const m of skel.matchAll(/\b(?:test\.)?beforeAll\s*\(/g)) {
      const open = skel.indexOf('(', m.index);
      if (/\.\s*(?:newPage|newContext)\s*\(/.test(skel.slice(open, closeAt(skel, open)))) add('shared-page', m.index);
    }
    onText('serial-mode', /describe\s*\.\s*serial\s*\(|\bmode\s*:\s*['"]serial['"]/g);
    onText('networkidle', /['"]networkidle['"]/g);
    onText('hardcoded-url', /\.\s*goto\s*\(\s*['"`]https?:\/\//g);
    onCode('positional-locator', /\.\s*(?:first|last)\s*\(\s*\)|\.\s*nth\s*\(/g);
    // Selector strings
    // Selector arguments: locator-style calls on anything; action methods only on page/frame, where
    // the first argument is a selector (on a locator it is the value, e.g. fill('text')).
    for (const m of text.matchAll(/(?:\b(?:locator|waitForSelector|frameLocator)|\$\$?(?:eval)?|\b(?:page|frame)\s*\.\s*(?:click|dblclick|fill|type|check|uncheck|hover|tap|press|selectOption|setInputFiles|focus|textContent|innerText|getAttribute|isVisible))\s*\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g)) {
      if (skel[m.index] !== text[m.index]) continue;
      const sel = m[2].trim();
      if (!sel || /^(?:text|role|internal|data-testid|id|label|placeholder|alt|title)=/.test(sel) || /^\[data-(?:testid|test-id|test|cy|qa)[=\]]/.test(sel) || sel.includes('${')) continue;
      if (/^(?:xpath=|\(?\.?\/\/)/.test(sel)) {
        add('xpath-selector', m.index);
        continue;
      }
      const noBrackets = sel.replace(/\[[^\]]*\]/g, '[]').replace(/\([^)]*\)/g, '()');
      const depth = noBrackets.split(/\s*>>\s*|\s*[>+~]\s*|\s+/).filter(Boolean).length;
      const generated = /\.(?:css|sc|jss|emotion|styled|makeStyles)-[A-Za-z0-9]{4,}|\.[A-Za-z][\w-]*__[\w-]*___?[A-Za-z0-9]{5}\b|\.[a-z]{1,3}-[a-f0-9]{6,}\b/.test(sel);
      if (generated) add('brittle-css', m.index, 'generated class name in a selector: changes on every build');
      else if (/:nth-(?:child|of-type|last-child|last-of-type)|:(?:first|last)-child/.test(sel)) add('brittle-css', m.index, 'selector depends on element position (nth-child)');
      else if (depth >= 4) add('brittle-css', m.index, `selector chains ${depth} levels of the DOM`);
      else add('css-selector', m.index);
    }
  }

  // Weak assertions
  for (const a of assertions) {
    const before = skel.slice(Math.max(0, a.index - 400), a.index);
    const prev = before.replace(/\s+$/, '');
    const awaited = /(?:\bawait|\breturn|=>)$/.test(prev) || (/[[,]$/.test(prev) && /Promise\s*\.\s*(?:all|allSettled|race)\s*\(\s*\[[^\]]*$/.test(before));
    if ((a.async || (pw && ASYNC_MATCHERS.has(a.matcher))) && !awaited) add('missing-await', a.index, `${a.poll ? 'expect.poll' : a.matcher} is async and not awaited: it checks nothing`);

    const nonRetry = pw && a.subject.match(/^await\s+[\s\S]*\.(\w+)\s*\([^()]*\)$|^(?:this\.)?page\s*\.\s*(url|title)\s*\(\s*\)$/);
    const method = nonRetry && (nonRetry[1] || nonRetry[2]);
    if (method && NON_RETRYING[method] && !a.poll) add('non-retrying-assertion', a.index, `expect(await ….${method}()) reads once; use await expect(…).${NON_RETRYING[method]}(…) so it retries`);

    const exp = a.expected[0] ?? '';
    if (pw && ['toBeTruthy', 'toBeDefined'].includes(a.matcher) && !a.negated && LOCATOR_SUBJECT.test(a.subject)) add('always-passes', a.index, `a locator or page object is always ${a.matcher === 'toBeTruthy' ? 'truthy' : 'defined'}: this never fails; use toBeVisible or a value matcher`);
    else if (LITERAL.test(a.subject) && (['toBe', 'toEqual', 'toStrictEqual'].includes(a.matcher) || VAGUE.has(a.matcher))) add('always-passes', a.index, 'asserts a constant, not the app');
    else if (['toHaveText', 'toContainText', 'toMatch'].includes(a.matcher) && !a.negated && MATCH_ALL.test(exp)) add('always-passes', a.index, `${a.matcher}(${exp}) matches any text`);
    else if (COMPARISON.test(a.subject) && (['toBeTruthy', 'toBeFalsy'].includes(a.matcher) || (['toBe', 'toEqual'].includes(a.matcher) && /^(?:true|false)$/.test(exp)))) add('boolean-assertion', a.index);
    else if (VAGUE.has(a.matcher) && !a.negated && !/^await\s/.test(a.subject)) add('vague-matcher', a.index);
    else if ((a.matcher === 'toBeGreaterThan' && exp === '0') || (a.matcher === 'toBeGreaterThanOrEqual' && exp === '1') || (a.matcher === 'toHaveCount' && a.negated && exp === '0')) add('loose-count', a.index);
  }

  // Per test
  for (const t of tests) {
    const own = assertions.filter((a) => a.index > t.start && a.index < t.end);
    const body = skel.slice(t.start, t.end);
    const usesHelper = helperCallRe?.test(body) ?? false;
    allTests.push({ file: rel(file), titlePath: t.titlePath, line: t.line, skipped: t.skipped, assertions: own.length, usesHelper });
    if (t.skipped) continue;
    const lastAssert = own.length ? own[own.length - 1].index : -1;
    // if (…) return;  before the last assertion
    for (const m of body.matchAll(/\bif\s*\(/g)) {
      const open = t.start + m.index + m[0].length - 1;
      const close = closeAt(skel, open);
      if (/^\s*(?:\{\s*(?:[^{};]*;\s*)?)?return\s*(?:;|\}|\n|$)/.test(skel.slice(close, close + 200)) && close < lastAssert) add('early-return', t.start + m.index);
    }
    // for (… of rows) { expect(…) } / rows.forEach(… expect …) over page items, with no count check
    const listVars = [...body.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*(?:await\s+)?[^;\n]*(?:\.(?:all|allTextContents|allInnerTexts|elementHandles)\s*\(\s*\)|\$\$\s*\(|\.count\s*\(\s*\))/g)].map((x) => x[1]);
    const fromPage = (expr) => /\.(?:all|allTextContents|allInnerTexts|elementHandles|count)\s*\(\s*\)|\$\$\s*\(/.test(expr) || listVars.some((v) => new RegExp(`(?<![\\w$])${v}(?![\\w$])`).test(expr));
    const countChecked = /toHaveCount\s*\(|toHaveLength\s*\(|\.length\s*\)\s*\.\s*(?:not\s*\.\s*)?(?:toBe|toEqual|toBeGreaterThan|toBeGreaterThanOrEqual)\b|(?:count|Count)\s*\)\s*\.\s*(?:toBe|toEqual|toBeGreaterThan)\b/.test(body);
    if (!countChecked) {
      for (const m of body.matchAll(/\bfor\s*\(/g)) {
        const open = t.start + m.index + m[0].length - 1;
        const close = closeAt(skel, open);
        const header = skel.slice(open, close);
        const after = skel.slice(close).match(/^\s*\{/);
        const loopBody = after ? skel.slice(close, closeAt(skel, close + after[0].length - 1)) : skel.slice(close, close + 200).split(/[;\n]/)[0];
        if (fromPage(header) && /(?<![\w$.])(?:expect|assert)\b/.test(loopBody)) add('assertion-in-loop', t.start + m.index);
      }
      for (const m of body.matchAll(/([\w$.()\]\[]+?)\s*\.\s*forEach\s*\(/g)) {
        const open = t.start + m.index + m[0].length - 1;
        if (fromPage(m[1]) && /(?<![\w$.])(?:expect|assert)\b/.test(skel.slice(open, closeAt(skel, open)))) add('assertion-in-loop', t.start + m.index);
      }
    }
    if (!own.length) {
      if (!usesHelper) add('no-assertions', t.start);
      continue;
    }
    // Judge strength on everything the test asserts, its helpers included.
    const viaHelpers = usesHelper ? assertionsThroughHelpers(body) : [];
    const all = [...own, ...viaHelpers];
    const helpers = [...new Set(viaHelpers.map((a) => a.helper))];
    const alsoIn = helpers.length ? ` (including ${helpers.join(', ')})` : '';
    if (all.every((a) => ((PRESENCE.has(a.matcher) && !a.negated) || (a.negated && ['toBeNull', 'toBeUndefined'].includes(a.matcher))) && !CONTENT_LOCATOR.test(a.subject))) add('presence-only', t.start, helpers.length ? `every assertion${alsoIn} only checks that something exists or is visible, not the outcome` : undefined);
    else if (all.every((a) => (a.negated && !['toBeNull', 'toBeUndefined'].includes(a.matcher)) || a.matcher === 'toBeHidden')) add('negative-only', t.start, helpers.length ? `every assertion${alsoIn} is negative: the test also passes on a blank or error page` : undefined);
    else if (all.every((a) => STATUS_SUBJECT.test(a.subject) || a.matcher === 'toBeOK')) add('status-only', t.start, helpers.length ? `only response statuses are asserted${alsoIn}, not what the response says or changes` : undefined);
  }
}

// ─── Playwright config ──────────────────────────────────────────────────────
// Settings that hide failures for the whole suite.

const CONFIG_RE = /(^|[\\/])playwright[\w.-]*\.config\.(c|m)?[jt]s$/;
let topLevel = [];
try {
  topLevel = fs.readdirSync(cwd).map((f) => path.join(cwd, f));
} catch {
  /* unreadable */
}
const configs = [...new Set([...walk(cwd).filter((f) => CONFIG_RE.test(f)), ...topLevel.filter((f) => CONFIG_RE.test(f))])].sort();

function addAt(file, text, index, rule, message, test) {
  const lines = text.split('\n');
  const line = text.slice(0, index).split('\n').length;
  const [category, severity, defaultMessage] = RULES[rule];
  const ignore = [lines[line - 1] ?? '', lines[line - 2] ?? ''].map((l) => l.match(/amikoo-audit-ignore\b([^\n]*)/)).find(Boolean);
  const ids = ignore ? (ignore[1].match(/[a-z]+(?:-[a-z]+)*/g) ?? []).filter((w) => RULES[w]) : [];
  findings.push({
    rule,
    category,
    severity,
    file: rel(file),
    line,
    ...(test ? { test } : {}),
    message: message ?? defaultMessage,
    code: squash(lines[line - 1] ?? '').slice(0, 160),
    ...(ignore && (!ids.length || ids.includes(rule)) ? { suppressed: true } : {}),
  });
}

for (const c of configs) {
  const text = textOf(c);
  const skel = skeleton(text);
  const inCode = (m) => skel[m.index] === text[m.index];
  for (const m of text.matchAll(/\bretries\s*:\s*([^,\n}]+)/g)) {
    // Only when some branch retries: `process.env.CI ? 0 : 0` retries nothing.
    if (!inCode(m) || !(m[1].match(/\d+/g) ?? ['1']).some((n) => Number(n) > 0)) continue;
    addAt(c, text, m.index, 'config-retries', `retries: ${m[1].trim()}: a test that fails and then passes on a retry is reported as flaky, and the run still passes. Keep retries only as a team decision, and track every flaky test`);
  }
  const fo = text.match(/\bforbidOnly\s*:\s*([^,\n}]+)/);
  if (!fo || /^false$/.test(fo[1].trim())) addAt(c, text, fo?.index ?? 0, 'config-forbid-only');
  for (const m of text.matchAll(/\bupdateSnapshots\s*:\s*['"`](all|changed)['"`]/g)) if (inCode(m)) addAt(c, text, m.index, 'config-update-snapshots', `updateSnapshots: '${m[1]}': screenshot and snapshot assertions rewrite their baseline instead of failing`);
  for (const m of text.matchAll(/\bignoreSnapshots\s*:\s*([^,\n}]+)/g)) if (inCode(m) && !/^false$/.test(m[1].trim())) addAt(c, text, m.index, 'config-ignore-snapshots', `ignoreSnapshots: ${m[1].trim()}: screenshot and snapshot assertions are not checked`);
  for (const m of text.matchAll(/\b(maxDiffPixelRatio|maxDiffPixels|threshold)\s*:\s*([\d.]+)/g)) {
    const v = Number(m[2]);
    const loose = (m[1] === 'maxDiffPixelRatio' && v > 0.05) || (m[1] === 'maxDiffPixels' && v > 500) || (m[1] === 'threshold' && v > 0.3);
    if (inCode(m) && loose) addAt(c, text, m.index, 'config-loose-screenshot', `${m[1]}: ${m[2]}: screenshots that differ this much still pass`);
  }
  for (const m of text.matchAll(/\b(testIgnore|grepInvert)\s*:\s*([^\n]+)/g)) if (inCode(m)) addAt(c, text, m.index, 'config-test-ignore', `${m[1]}: ${squash(m[2]).replace(/,$/, '').slice(0, 80)}: tests matching this never run; check the exclusion is deliberate`);
}

// ─── A Playwright JSON report: what happened when the suite ran ─────────────

let runtime;
if (reportArg) {
  let report;
  try {
    report = JSON.parse(fs.readFileSync(path.resolve(reportArg), 'utf8'));
  } catch (e) {
    out({ ok: false, error: `Could not read the report ${reportArg}: ${e.message}` }, 2);
  }
  const rootDir = report.config?.rootDir ?? cwd;
  const staticSkips = new Set(findings.filter((f) => f.rule === 'skipped-test').map((f) => `${f.file}:${f.line}`));
  runtime = { report: rel(path.resolve(reportArg)), startTime: report.stats?.startTime, tests: 0, flaky: 0, expectedFailures: 0, skipped: 0, retriesInRun: 0 };
  const walkSuite = (suite, titles) => {
    const here = suite.title && suite.title !== suite.file && !/\.(c|m)?[jt]sx?$/.test(suite.title) ? [...titles, suite.title] : titles;
    for (const spec of suite.specs ?? []) {
      const abs = path.resolve(rootDir, spec.file ?? suite.file ?? '');
      const titlePath = [...here, spec.title].join(' › ');
      const where = `${rel(abs)}:${spec.line}`;
      const byRule = new Map();
      for (const t of spec.tests ?? []) {
        runtime.tests++;
        const results = t.results ?? [];
        runtime.retriesInRun += results.filter((r) => r.retry > 0).length;
        const project = t.projectName || 'default';
        if (t.status === 'flaky') {
          const failedTimes = results.filter((r) => r.status !== 'passed' && r.status !== 'skipped').length;
          (byRule.get('passed-on-retry') ?? byRule.set('passed-on-retry', []).get('passed-on-retry')).push(`${project}: failed ${failedTimes}×, passed on retry ${results.find((r) => r.status === 'passed')?.retry ?? '?'}`);
          runtime.flaky++;
        } else if (t.expectedStatus === 'failed' && t.status === 'expected') {
          (byRule.get('expected-failure-ran') ?? byRule.set('expected-failure-ran', []).get('expected-failure-ran')).push(project);
          runtime.expectedFailures++;
        } else if (t.status === 'skipped') {
          runtime.skipped++;
          const why = (t.annotations ?? []).filter((a) => /skip|fixme/.test(a.type)).map((a) => a.description).filter(Boolean);
          if (!staticSkips.has(where)) (byRule.get('skipped-at-runtime') ?? byRule.set('skipped-at-runtime', []).get('skipped-at-runtime')).push(`${project}${why.length ? `: ${why.join('; ')}` : ''}`);
        }
      }
      for (const [rule, details] of byRule) {
        const [category, severity, message] = RULES[rule];
        findings.push({ rule, category, severity, file: rel(abs), line: spec.line, test: titlePath, message: `${message} (${[...new Set(details)].join(', ')})`, code: '', source: 'run' });
      }
    }
    for (const child of suite.suites ?? []) walkSuite(child, here);
  };
  for (const s of report.suites ?? []) walkSuite(s, []);
}

// ─── Is each test genuinely verified? ───────────────────────────────────────
// not verified: it can't fail on the behavior (no assertion, test.fail, or every assertion is
// one that can't fail); weakly verified: it can pass with the behavior broken in common cases;
// verified: neither. Tests that assert through a helper count as verified unless flagged.

const NOT_VERIFIED = new Set(['no-assertions', 'expected-failure']);
const CANT_FAIL = new Set(['always-passes', 'missing-await']);
const WEAK = new Set(['presence-only', 'negative-only', 'status-only', 'assertion-in-loop', 'conditional-assertion', 'early-return', 'skip-on-page-state', 'assertion-in-try-catch', 'swallowed-error', 'always-passes', 'missing-await']);
const verification = { tests: allTests.length, verified: 0, weak: 0, notVerified: 0, skipped: 0 };
for (const t of allTests) {
  if (t.skipped) {
    verification.skipped++;
    continue;
  }
  const mine = findings.filter((f) => !f.suppressed && f.file === t.file && f.test === t.titlePath && f.source !== 'run');
  const cantFail = new Set(mine.filter((f) => CANT_FAIL.has(f.rule)).map((f) => f.line)).size;
  if (mine.some((f) => NOT_VERIFIED.has(f.rule)) || (t.assertions > 0 && !t.usesHelper && cantFail >= t.assertions)) verification.notVerified++;
  else if (mine.some((f) => WEAK.has(f.rule))) verification.weak++;
  else verification.verified++;
}

// ─── Output ─────────────────────────────────────────────────────────────────

const SEV = { high: 0, medium: 1, low: 2 };
findings.sort((a, b) => SEV[a.severity] - SEV[b.severity] || a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file) || a.line - b.line);
const active = findings.filter((f) => !f.suppressed);
const byRule = {};
for (const f of findings) {
  const r = (byRule[f.rule] ??= { category: f.category, severity: f.severity, count: 0, suppressed: 0, at: [] });
  if (f.suppressed) r.suppressed++;
  else {
    r.count++;
    if (r.at.length < 3) r.at.push(`${f.file}:${f.line}`);
  }
}
const fileScore = {};
for (const f of active) fileScore[f.file] = (fileScore[f.file] ?? 0) + { high: 5, medium: 2, low: 1 }[f.severity];
const testsWithHigh = new Set(active.filter((f) => f.severity === 'high' && f.test).map((f) => `${f.file}›${f.test}`)).size;

const summary = {
  scanned: { testFiles: testFiles.filter((f) => scope.has(f)).length, supportFiles: scope.size - testFiles.length, tests: testCount, assertions: assertionCount },
  findings: {
    high: active.filter((f) => f.severity === 'high').length,
    medium: active.filter((f) => f.severity === 'medium').length,
    low: active.filter((f) => f.severity === 'low').length,
    suppressed: findings.length - active.length,
  },
  byCategory: {
    'weak-assertion': active.filter((f) => f.category === 'weak-assertion').length,
    'masked-failure': active.filter((f) => f.category === 'masked-failure').length,
    'anti-pattern': active.filter((f) => f.category === 'anti-pattern').length,
  },
  verification,
  testsWithHighFindings: testsWithHigh,
  fixedWaitMsInCode: fixedWaitMs,
  configs: configs.map(rel),
  ...(runtime ? { runtime } : {}),
};

const outFile = path.resolve(outArg ?? path.join('.amikoo', 'audit', `audit-${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({ roots: roots.map(rel), scannedAt: new Date().toISOString(), ...summary, byRule, files: [...scope].map(rel).sort(), findings }, null, 2) + '\n');

out({
  ok: true,
  ...summary,
  byRule: Object.fromEntries(Object.entries(byRule).sort(([, a], [, b]) => SEV[a.severity] - SEV[b.severity] || b.count - a.count)),
  topFiles: Object.entries(fileScore).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([file, score]) => ({ file, score })),
  details: rel(outFile),
});

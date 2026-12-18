#!/usr/bin/env node
// Inventory of a Cypress or Selenium (selenium-webdriver, JS/TS) suite before a
// migration to Playwright, and parity check after it. Run from the project root.
//
//   node inventory.mjs [source-path] [--framework cypress|selenium] [--out <file>]
//   node inventory.mjs [source-path] --target <playwright-test-dir> [--out <file>]
//
// Static and read-only: it never runs or changes a test. Writes the full
// inventory (every file, test, assertion count and risky pattern, with lines) to
// .amikoo/migration/inventory-<stamp>.json and prints a summary as one JSON object.
// Env and config values are never printed, only their names.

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
const opt = (f, d) => {
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const VALUED = new Set(['--framework', '--out', '--target']);
const positional = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && VALUED.has(argv[i - 1])));

function out(obj, code = 0) {
  writeStdout(JSON.stringify(obj, null, 2) + '\n');
  process.exit(code);
}

const cwd = process.cwd();
const root = path.resolve(positional[0] ?? '.');
const targetDir = opt('--target') ? path.resolve(opt('--target')) : null;
const forced = opt('--framework');
if (!fs.existsSync(root)) out({ ok: false, error: `Not found: ${positional[0]}` }, 2);
if (targetDir && !fs.existsSync(targetDir)) out({ ok: false, error: `Target not found: ${opt('--target')}` }, 2);
if (forced && !['cypress', 'selenium'].includes(forced)) out({ ok: false, error: '--framework must be cypress or selenium' }, 2);

const rel = (p) => path.relative(cwd, p).split(path.sep).join('/') || '.';
const readJson = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};

// ─── Files ──────────────────────────────────────────────────────────────────

const SKIP_DIRS = new Set(['node_modules', '.git', '.amikoo', 'dist', 'build', 'out', 'coverage', '.next', 'playwright-report', 'test-results', 'screenshots', 'videos', 'downloads']);
const CODE_RE = /\.(c|m)?[jt]sx?$/;

function walk(dir, found = [], depth = 12) {
  if (depth < 0) return found;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(full, found, depth - 1);
    } else if (e.isFile()) found.push(full);
  }
  return found;
}

const rootIsFile = fs.statSync(root).isFile();
const allFiles = rootIsFile ? [root] : walk(root);
const codeFiles = allFiles.filter((f) => CODE_RE.test(f) && !f.endsWith('.d.ts'));
const textCache = new Map();
const textOf = (f) => {
  if (!textCache.has(f)) {
    let t = '';
    try {
      t = fs.readFileSync(f, 'utf8');
    } catch {
      /* unreadable */
    }
    textCache.set(f, t);
  }
  return textCache.get(f);
};

// ─── Code skeleton ──────────────────────────────────────────────────────────
// Comments and string contents blanked to spaces (newlines kept), so brace and
// paren matching and pattern searches only see code. Regex literals are not
// recognised; a brace inside one can skew a range, which is acceptable here.

function skeleton(text) {
  const s = text.split('');
  let i = 0;
  const n = s.length;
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

// Index just past the ")" that closes the "(" at openIdx, in the skeleton.
function closeParen(skel, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < skel.length; i++) {
    if (skel[i] === '(') depth++;
    else if (skel[i] === ')' && --depth === 0) return i + 1;
  }
  return skel.length;
}

// ─── URLs ───────────────────────────────────────────────────────────────────
// URLs found in code or config can carry credentials (a user name and password before
// the host) or tokens in the query. Only report what is safe to print.

function safeOrigin(u) {
  try {
    return new URL(u).origin;
  } catch {
    return null;
  }
}

function safeUrl(u) {
  try {
    const url = new URL(u);
    return `${url.origin}${url.pathname === '/' ? '' : url.pathname}${url.search || url.hash ? ' (query/hash removed)' : ''}`;
  } catch {
    return '(not a literal URL)';
  }
}

// ─── Tests ──────────────────────────────────────────────────────────────────

const CALL_RE = /(?<![\w.$])((?:test\.describe|describe|context|suite|xdescribe|xcontext|fdescribe|it|xit|fit|specify|test)(?:\.(?:only|skip|fixme|todo|serial|parallel))*)\s*\(\s*(['"`])/g;

// it.each([...])('case %s', ...) and friends: the title is a template, so these
// are reported as unresolved rather than counted as tests.
const PARAM_RE = /(?<![\w.$])(?:it|test|specify|describe)(?:\.(?:only|skip|concurrent))*\.each\b/g;

function findParameterized(file) {
  const text = textOf(file);
  const skel = skeleton(text);
  return [...text.matchAll(PARAM_RE)].filter((m) => skel[m.index] === text[m.index]).map((m) => lineAt(text, m.index));
}

function readString(text, start, quote) {
  let i = start;
  let v = '';
  while (i < text.length && text[i] !== quote) {
    if (text[i] === '\\') {
      v += text[i + 1] ?? '';
      i += 2;
    } else v += text[i++];
  }
  return v;
}

const ASSERT_RE = {
  cypress: [/\.should\s*\(/g, /\.and\s*\(/g, /\bexpect\s*\(/g, /\bassert(?:\.\w+)?\s*\(/g],
  selenium: [/\bexpect(?:\.soft)?\s*\(/g, /\bassert(?:\.\w+)?\s*\(/g, /\.should(?:\.\w+)+/g],
  playwright: [/\bexpect(?:\.soft|\.poll)?\s*\(/g],
};

function countIn(skel, from, to, patterns) {
  const slice = skel.slice(from, to);
  return patterns.reduce((sum, re) => sum + (slice.match(new RegExp(re.source, 'g'))?.length ?? 0), 0);
}

function findTests(file, kind) {
  const text = textOf(file);
  const skel = skeleton(text);
  const blocks = [];
  for (const m of text.matchAll(CALL_RE)) {
    if (skel[m.index] !== text[m.index]) continue; // inside a string or comment
    const name = m[1];
    const quoteIdx = m.index + m[0].length - 1;
    const title = readString(text, quoteIdx + 1, m[2]).replace(/\s+/g, ' ').trim();
    const openIdx = text.indexOf('(', m.index + name.length);
    const end = closeParen(skel, openIdx);
    blocks.push({
      kind: /describe|context|suite/.test(name) ? 'describe' : 'test',
      title,
      start: m.index,
      end,
      line: lineAt(text, m.index),
      skipped: /^x|\.(skip|fixme|todo)\b/.test(name),
      only: /\.only\b|^f(it|describe)$/.test(name),
    });
  }
  const describes = blocks.filter((b) => b.kind === 'describe');
  return blocks
    .filter((b) => b.kind === 'test')
    .map((t) => {
      const parents = describes.filter((d) => d.start < t.start && d.end >= t.end).sort((a, b) => a.start - b.start);
      return {
        title: t.title,
        titlePath: [...parents.map((d) => d.title), t.title],
        line: t.line,
        // An unconditional test.skip() / test.fixme() inside the body skips it too.
        skipped:
          t.skipped ||
          parents.some((d) => d.skipped) ||
          /\btest\.(skip|fixme)\(\s*(\)|true\s*[,)])/.test(skel.slice(t.start, t.end)),
        only: t.only,
        assertions: countIn(skel, t.start, t.end, ASSERT_RE[kind]),
      };
    });
}

// ─── Risky patterns ─────────────────────────────────────────────────────────
// Each needs a decision during the migration; see the mapping references.

const RISKS = {
  cypress: {
    fixedWait: /\bcy\.wait\(\s*\d/g,
    networkAliasWait: /\bcy\.wait\(\s*['"`\[]/g,
    intercept: /\bcy\.(intercept|route|server)\s*\(/g,
    apiRequest: /\bcy\.request\s*\(/g,
    session: /\bcy\.session\s*\(/g,
    crossOrigin: /\bcy\.origin\s*\(/g,
    nodeTask: /\bcy\.task\s*\(/g,
    clock: /\bcy\.(clock|tick)\s*\(/g,
    stubOrSpy: /\bcy\.(stub|spy)\s*\(/g,
    windowAccess: /\bcy\.(window|document)\s*\(/g,
    iframe: /iframe/gi,
    newTab: /removeAttr['"`],\s*['"`]target|window\.open/g,
    fileUpload: /\.(selectFile|attachFile)\s*\(/g,
    download: /download/gi,
    xpath: /\bcy\.xpath\s*\(/g,
    conditionalOnDom: /\.then\(\s*\(?\s*\$\w*/g,
  },
  selenium: {
    fixedWait: /\.sleep\s*\(|setTimeout\s*\(/g,
    implicitWait: /implicit\s*:|implicitlyWait/g,
    explicitWait: /\.wait\s*\(\s*until\./g,
    xpath: /By\.xpath\s*\(/g,
    iframe: /switchTo\(\)\s*\.frame\s*\(/g,
    windows: /switchTo\(\)\s*\.window\s*\(|getAllWindowHandles\s*\(/g,
    alert: /switchTo\(\)\s*\.alert\s*\(/g,
    executeScript: /\.execute(Async)?Script\s*\(/g,
    actions: /\.actions\s*\(/g,
    remoteGrid: /\.usingServer\s*\(/g,
    cookies: /manage\(\)\s*\.(addCookie|deleteCookie|deleteAllCookies|getCookies?)\s*\(/g,
    fileUpload: /sendKeys\s*\([^)]*(path\.|__dirname|process\.cwd|\.(png|jpe?g|pdf|csv|txt|xlsx?|docx?)['"`])/g,
    download: /download/gi,
  },
};

function findRisks(file, kind) {
  const text = textOf(file);
  const skel = skeleton(text);
  const hits = {};
  for (const [name, re] of Object.entries(RISKS[kind])) {
    // Patterns that need string content (aliases, file names) run on the text but
    // must start in code; the rest run on the skeleton.
    const onText = ['networkAliasWait', 'newTab', 'fileUpload', 'iframe', 'download'].includes(name);
    const src = onText ? text : skel;
    const lines = [];
    for (const m of src.matchAll(new RegExp(re.source, re.flags))) {
      if (onText && name !== 'iframe' && name !== 'download' && skel[m.index] !== text[m.index]) continue;
      lines.push(lineAt(text, m.index));
    }
    if (lines.length) hits[name] = [...new Set(lines)];
  }
  return hits;
}

function namesUsed(files) {
  const env = new Set();
  const origins = new Set();
  for (const f of files) {
    const t = textOf(f);
    for (const m of t.matchAll(/process\.env\.([A-Za-z_][\w]*)|process\.env\[\s*['"`]([^'"`]+)/g)) env.add(m[1] ?? m[2]);
    for (const m of t.matchAll(/Cypress\.env\(\s*['"`]([^'"`]+)/g)) env.add(`Cypress.env:${m[1]}`);
    for (const m of t.matchAll(/['"`](https?:\/\/[^'"`\s]+)/g)) {
      const origin = safeOrigin(m[1]);
      if (origin) origins.add(origin);
    }
  }
  return { env: [...env].sort(), origins: [...origins].sort() };
}

// ─── Relative import graph (Selenium suites keep the driver in helpers) ─────

function importsOf(file) {
  const t = textOf(file);
  const specs = [...t.matchAll(/(?:from\s+|require\(\s*|import\(\s*)['"`](\.{1,2}\/[^'"`]+)['"`]/g)].map((m) => m[1]);
  const resolved = [];
  for (const s of specs) {
    const base = path.resolve(path.dirname(file), s);
    const candidates = [base, ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].map((e) => base + e), ...['index.ts', 'index.js'].map((e) => path.join(base, e))];
    const hit = candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
    if (hit) resolved.push(hit);
    else if (/\.js$/.test(base) && fs.existsSync(base.replace(/\.js$/, '.ts'))) resolved.push(base.replace(/\.js$/, '.ts'));
  }
  return resolved;
}

// ─── Detection ──────────────────────────────────────────────────────────────

const pkgPath = path.join(rootIsFile ? path.dirname(root) : root, 'package.json');
const pkg = readJson(pkgPath) ?? readJson(path.join(cwd, 'package.json')) ?? {};
const deps = { ...pkg.dependencies, ...pkg.devDependencies };
const usesPlaywright = (t) => /['"`]@playwright\/test['"`]/.test(t);

// Minimal glob → RegExp for Cypress specPattern: **, *, ?, {a,b}.
function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += glob[i + 2] === '/' ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const close = glob.indexOf('}', i);
      re += `(?:${glob.slice(i + 1, close).split(',').map((p) => p.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|')})`;
      i = close;
    } else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

// Every specPattern in a Cypress config, grouped by the key of the block that holds it: Cypress 10+
// has one per testing type ({ e2e: [globs], component: [globs] }). A value that isn't a string or
// array literal (a variable, say) can't be read statically: it is counted in `unread`.
function readSpecPatterns(configFile) {
  const specPattern = {};
  let unread = 0;
  if (!configFile) return { specPattern, unread };
  const t = textOf(configFile);
  const skel = skeleton(t);
  for (const m of t.matchAll(/(?<![\w$])(['"]?)specPattern\1\s*:\s*/g)) {
    if (skel[m.index] !== t[m.index]) continue; // inside a string or comment
    const value = t.slice(m.index + m[0].length).match(/^(?:(['"`])[^'"`]*\1|\[[^\]]*\])/)?.[0];
    if (!value || value.includes('${')) {
      unread++;
      continue;
    }
    // The testing type: the key in front of the object literal that holds this one.
    let open = -1;
    for (let i = m.index - 1, depth = 0; i >= 0; i--) {
      if (skel[i] === '}') depth++;
      else if (skel[i] === '{') {
        if (depth === 0) {
          open = i;
          break;
        }
        depth--;
      }
    }
    const type = (open >= 0 && t.slice(0, open).match(/['"]?([\w$]+)['"]?\s*:\s*$/)?.[1]) || 'config';
    (specPattern[type] ??= []).push(...[...value.matchAll(/(['"`])([^'"`]+)\1/g)].map((g) => g[2]));
  }
  return { specPattern, unread };
}

function detectCypress() {
  // The config usually sits at the project root, outside a cypress/ source folder.
  const rootCandidates = ['cypress.config.js', 'cypress.config.ts', 'cypress.config.cjs', 'cypress.config.mjs', 'cypress.json'].map((n) => path.join(cwd, n));
  const configFile =
    allFiles.find((f) => /(^|[\\/])cypress\.(config\.(c|m)?[jt]s|json)$/.test(f)) ?? rootCandidates.find((f) => fs.existsSync(f));
  const inCypressDir = (f) => /[\\/]cypress[\\/]/.test(f);
  // Every specPattern in the config (e2e and component, strings or arrays) also defines specs.
  const { specPattern, unread } = readSpecPatterns(configFile);
  const patterns = Object.values(specPattern).flat().map((g) => globToRegex(g.replace(/^\.\//, '')));
  const configDir = configFile ? path.dirname(configFile) : root;
  const matchesPattern = (f) => patterns.some((re) => re.test(path.relative(configDir, f).split(path.sep).join('/')));
  const specs = codeFiles.filter(
    (f) =>
      !usesPlaywright(textOf(f)) &&
      (/\.cy\.(c|m)?[jt]sx?$/.test(f) || (inCypressDir(f) && /[\\/](integration|e2e|component)[\\/]/.test(f)) || matchesPattern(f)),
  );
  if (!configFile && !deps.cypress && !specs.length) return null;
  const support = codeFiles.filter((f) => inCypressDir(f) && !specs.includes(f));
  // Specs the patterns missed would silently drop out of the counts, the plan and parity.
  const warnings = [];
  if (unread) warnings.push(`${rel(configFile)}: ${unread} specPattern value(s) are not string or array literals and were not read. Specs they select may be missing.`);
  const testsOutsideSpecs = support.filter((f) => findTests(f, 'cypress').length);
  if (testsOutsideSpecs.length) {
    const names = testsOutsideSpecs.map(rel);
    warnings.push(`${names.length} file(s) under cypress/ define tests but match no spec pattern, so they are counted as support files and their tests are not counted: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ', …' : ''}`);
  }
  const fixtures = allFiles.filter((f) => /[\\/]cypress[\\/]fixtures[\\/]/.test(f));
  const commands = [];
  for (const f of [...support, ...specs]) {
    const t = textOf(f);
    for (const m of t.matchAll(/Cypress\.Commands\.(add|overwrite|addQuery)\(\s*['"`]([^'"`]+)/g)) {
      commands.push({ name: m[2], kind: m[1], file: rel(f), line: lineAt(t, m.index) });
    }
  }
  const config = { file: configFile ? rel(configFile) : null };
  if (configFile) {
    const t = textOf(configFile);
    const grab = (re) => t.match(re)?.[1];
    const baseUrl = grab(/baseUrl['"]?\s*:\s*['"`]([^'"`]+)/);
    config.baseUrl = baseUrl ? safeUrl(baseUrl) : undefined;
    config.viewport = [grab(/viewportWidth['"]?\s*:\s*(\d+)/), grab(/viewportHeight['"]?\s*:\s*(\d+)/)].filter(Boolean).join('x') || undefined;
    config.retries = grab(/retries['"]?\s*:\s*(\{[^}]*\}|\d+)/)?.replace(/\s+/g, ' ');
    if (Object.keys(specPattern).length) config.specPattern = specPattern;
    config.defaultCommandTimeout = grab(/defaultCommandTimeout['"]?\s*:\s*(\d+)/);
    config.testIsolation = grab(/testIsolation['"]?\s*:\s*(true|false)/);
    // Keys only: a key follows "{" or ","; values (which may be secrets) are never read out.
    const envBlock = grab(/\benv['"]?\s*:\s*(\{[^}]*\})/) ?? '';
    const envKeys = [...envBlock.matchAll(/[{,]\s*['"]?([A-Za-z_$][\w$-]*)['"]?\s*:/g)].map((m) => m[1]);
    if (envKeys.length) config.envKeys = envKeys;
  }
  const envFile =
    allFiles.find((f) => /(^|[\\/])cypress\.env\.json$/.test(f)) ?? [path.join(cwd, 'cypress.env.json')].find((f) => fs.existsSync(f));
  if (envFile) config.envFileKeys = Object.keys(readJson(envFile) ?? {});
  for (const k of Object.keys(config)) if (config[k] === undefined) delete config[k];
  return { framework: 'cypress', version: deps.cypress ?? null, runner: 'cypress', config, specs, support, fixtures, commands, warnings };
}

function detectSelenium() {
  const direct = codeFiles.filter((f) => /['"`]selenium-webdriver(\/[\w-]+)?['"`]/.test(textOf(f)));
  if (!direct.length && !deps['selenium-webdriver']) return null;
  // Every file that reaches selenium-webdriver through relative imports.
  const reaches = new Map(direct.map((f) => [f, true]));
  const visit = (f, seen = new Set()) => {
    if (reaches.has(f)) return reaches.get(f);
    if (seen.has(f)) return false;
    seen.add(f);
    const r =
      /['"`]selenium-webdriver(\/[\w-]+)?['"`]/.test(textOf(f)) ||
      importsOf(f).some((g) => visit(g, seen)) ||
      /\bdriver\s*\.\s*(get|findElement|wait|quit)\s*\(/.test(textOf(f));
    reaches.set(f, r);
    return r;
  };
  const related = codeFiles.filter((f) => !usesPlaywright(textOf(f)) && !/[\\/]cypress[\\/]|\.cy\./.test(f) && visit(f));
  const hasTests = (f) => findTests(f, 'selenium').length > 0 || findParameterized(f).length > 0;
  const specs = related.filter(hasTests);
  const support = related.filter((f) => !specs.includes(f));
  const runner = ['@cucumber/cucumber', 'mocha', 'jest', 'jasmine', 'vitest'].find((r) => deps[r]) ?? null;
  const browsers = new Set();
  for (const f of related) for (const m of textOf(f).matchAll(/forBrowser\(\s*['"`]([^'"`]+)/g)) browsers.add(m[1]);
  const mocharc = allFiles.find((f) => /(^|[\\/])\.mocharc\.(js|cjs|json|ya?ml)$/.test(f));
  const config = { runnerConfig: mocharc ? rel(mocharc) : undefined, browsers: [...browsers] };
  if (mocharc) {
    const t = textOf(mocharc);
    config.timeout = t.match(/timeout['"]?\s*:\s*['"]?(\d+)/)?.[1];
    config.retries = t.match(/retries['"]?\s*:\s*(\d+)/)?.[1];
    config.spec = t.match(/spec['"]?\s*:\s*(['"][^'"]+['"]|\[[^\]]*\])/)?.[1];
  }
  for (const k of Object.keys(config)) if (config[k] === undefined) delete config[k];
  return { framework: 'selenium', version: deps['selenium-webdriver'] ?? null, runner, config, specs, support, fixtures: [], commands: [] };
}

const found = [detectCypress(), detectSelenium()].filter(Boolean);
const bdd = {
  featureFiles: allFiles.filter((f) => f.endsWith('.feature')).length,
  cucumber: Boolean(deps['@cucumber/cucumber'] || deps['cypress-cucumber-preprocessor'] || deps['@badeball/cypress-cucumber-preprocessor']),
};
// Without --framework, prefer a suite that has specs under the given path: the root
// package.json can list both cypress and selenium-webdriver.
const chosen = forced ? found.find((s) => s.framework === forced) : found.find((s) => s.specs.length) ?? found[0];
if (!chosen) {
  out({
    ok: false,
    error: forced ? `No ${forced} suite found under ${rel(root)}.` : `No Cypress or selenium-webdriver suite found under ${rel(root)}.`,
    frameworksFound: found.map((s) => s.framework),
  }, 1);
}

const kind = chosen.framework;
const warnings = chosen.warnings?.length ? chosen.warnings : undefined;
const files = chosen.specs.map((f) => ({ file: rel(f), tests: findTests(f, kind), parameterized: findParameterized(f), risks: findRisks(f, kind) }));
const supportFiles = chosen.support.map((f) => ({ file: rel(f), risks: findRisks(f, kind) }));
const tests = files.flatMap((f) => f.tests.map((t) => ({ ...t, file: f.file })));

const riskSummary = {};
for (const f of [...files, ...supportFiles]) {
  for (const [name, lines] of Object.entries(f.risks)) {
    const r = (riskSummary[name] ??= { count: 0, at: [] });
    r.count += lines.length;
    if (r.at.length < 5) r.at.push(`${f.file}:${lines[0]}`);
  }
}

const parameterized = files.flatMap((f) => f.parameterized.map((line) => `${f.file}:${line}`));

const source = {
  framework: kind,
  version: chosen.version,
  runner: chosen.runner,
  config: chosen.config,
  counts: {
    specFiles: files.length,
    tests: tests.length,
    skipped: tests.filter((t) => t.skipped).length,
    only: tests.filter((t) => t.only).length,
    parameterizedUnresolved: files.reduce((n, f) => n + f.parameterized.length, 0),
    assertions: tests.reduce((s, t) => s + t.assertions, 0),
    supportFiles: supportFiles.length,
    fixtures: chosen.fixtures.length,
    customCommands: chosen.commands.length,
  },
  ...namesUsed([...chosen.specs, ...chosen.support]),
  risks: riskSummary,
  // Parameterized registrations (it.each and similar): count their cases by hand.
  parameterizedAt: parameterized.length ? parameterized : undefined,
};

// ─── Parity with the Playwright target ──────────────────────────────────────

const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').replace(/[.!?:;,\s]+$/, '').trim();
let parity;
if (targetDir) {
  const tFiles = (fs.statSync(targetDir).isFile() ? [targetDir] : walk(targetDir)).filter(
    // Specs often import `test` from a local fixtures file instead of @playwright/test.
    (f) => CODE_RE.test(f) && !f.endsWith('.d.ts') && (usesPlaywright(textOf(f)) || /\.(spec|test)\.[cm]?[jt]sx?$/.test(f)),
  );
  const tTests = tFiles.flatMap((f) => findTests(f, 'playwright').map((t) => ({ ...t, file: rel(f) })));
  const byPath = new Map();
  const byLeaf = new Map();
  for (const t of tTests) {
    byPath.set(norm(t.titlePath.join(' › ')), [...(byPath.get(norm(t.titlePath.join(' › '))) ?? []), t]);
    byLeaf.set(norm(t.title), [...(byLeaf.get(norm(t.title)) ?? []), t]);
  }
  const used = new Set();
  const pairs = [];
  const missing = [];
  // Skipped source tests aren't migrated (the skill records them as "skipped in source"):
  // without a match they're listed apart, never as missing.
  const skippedInSource = [];
  for (const s of tests) {
    const full = (byPath.get(norm(s.titlePath.join(' › '))) ?? []).find((t) => !used.has(t));
    const leaf = full ? null : byLeaf.get(norm(s.title));
    const t = full ?? (leaf?.length === 1 && !used.has(leaf[0]) ? leaf[0] : null);
    const src = { title: s.titlePath.join(' › '), at: `${s.file}:${s.line}`, assertions: s.assertions, skipped: s.skipped };
    if (!t) {
      (s.skipped ? skippedInSource : missing).push(src);
      continue;
    }
    used.add(t);
    pairs.push({
      source: src,
      target: { title: t.titlePath.join(' › '), at: `${t.file}:${t.line}`, assertions: t.assertions, skipped: t.skipped },
      matchedBy: full ? 'title path' : 'test title',
    });
  }
  const extra = tTests.filter((t) => !used.has(t)).map((t) => ({ title: t.titlePath.join(' › '), at: `${t.file}:${t.line}` }));
  parity = {
    target: rel(targetDir),
    targetTests: tTests.length,
    migratable: tests.filter((t) => !t.skipped).length,
    matched: pairs.filter((p) => !p.source.skipped).length,
    missing,
    skippedInSource,
    // Skipped in the source but migrated anyway: should be empty.
    skippedSourceMigrated: pairs.filter((p) => p.source.skipped).map((p) => ({ source: p.source.at, target: p.target.at })),
    // Counts are static and approximate (assertions in helpers are not counted):
    // a gap is a prompt to compare the two tests, not a verdict.
    assertionGaps: pairs.filter((p) => p.target.assertions < p.source.assertions).map((p) => ({ source: p.source.at, target: p.target.at, source_assertions: p.source.assertions, target_assertions: p.target.assertions })),
    skippedInTarget: pairs.filter((p) => p.target.skipped && !p.source.skipped).map((p) => p.target.at),
    extra,
    // Parameterized registrations on either side can't be matched by title:
    // compare their cases by hand before claiming parity.
    unresolved: [...parameterized.map((at) => `source ${at}`), ...tFiles.flatMap((f) => findParameterized(f).map((l) => `target ${rel(f)}:${l}`))],
    pairs,
  };
}

// ─── Output ─────────────────────────────────────────────────────────────────

const outFile = path.resolve(opt('--out', path.join('.amikoo', 'migration', `inventory-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)));
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(
  outFile,
  JSON.stringify({ root: rel(root), warnings, source, bdd, commands: chosen.commands, fixtures: chosen.fixtures.map(rel), files, supportFiles, parity }, null, 2) + '\n',
);

out({
  ok: true,
  root: rel(root),
  frameworksFound: found.map((s) => s.framework),
  warnings,
  source,
  bdd: bdd.featureFiles || bdd.cucumber ? bdd : undefined,
  parity: parity && {
    target: parity.target,
    sourceTests: tests.length,
    skippedInSource: parity.skippedInSource.length,
    migratable: parity.migratable,
    targetTests: parity.targetTests,
    matched: parity.matched,
    missing: parity.missing.length,
    skippedSourceMigrated: parity.skippedSourceMigrated.length,
    assertionGaps: parity.assertionGaps.length,
    skippedInTarget: parity.skippedInTarget.length,
    extra: parity.extra.length,
    unresolved: parity.unresolved.length,
  },
  inventory: rel(outFile),
});

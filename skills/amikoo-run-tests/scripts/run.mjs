#!/usr/bin/env node
// Amikoo Playwright runner. Run from the root of the project under test.
//
//   node run.mjs [--config <path>] [--grep <text>] [--repeat-each <n>] [--project <name>]
//                [--out <dir>] [--headed] [--replace-reporters] [--no-capture]
//                [-- <extra playwright args>]
//   node run.mjs --report <report.json>       summarize an existing JSON report
//
// Each run writes report.json, output.log, test-results/ (traces, screenshots) and
// capture/ (the failure capture: page elements and numbered screenshots) to its own
// folder, .amikoo/runs/<timestamp>/, so reruns never overwrite earlier evidence.
// The project's own reporters keep running unless --replace-reporters is given.
// Prints one JSON summary to stdout.

import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { captureFor } from './capture-evidence.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CAPTURE_HOOK = path.join(HERE, 'capture', 'hook', 'register.cjs');
const CAPTURE_REPORTER = path.join(HERE, 'capture', 'dist', 'reporter.cjs');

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
const dashdash = argv.indexOf('--');
const own = dashdash >= 0 ? argv.slice(0, dashdash) : argv;
const extra = dashdash >= 0 ? argv.slice(dashdash + 1) : [];
const has = (f) => own.includes(f);
// The runner sets the run's reporters: its JSON report feeds the summary. A --reporter after --
// would replace them.
const reporterArg = extra.find((a) => a === '--reporter' || a.startsWith('--reporter='));
const opt = (f, d) => {
  const i = own.indexOf(f);
  return i >= 0 && own[i + 1] ? own[i + 1] : d;
};

function fail(message, code = 2) {
  writeStdout(JSON.stringify({ ok: false, error: message }, null, 2) + '\n');
  process.exit(code);
}

const stripAnsi = (s) => String(s ?? '').replace(/\u001b\[[0-9;]*m/g, '');
const firstLines = (s, n = 6) => stripAnsi(s).split('\n').filter((l) => l.trim()).slice(0, n).join('\n');

// Flatten a Playwright JSON report into totals + one entry per non-passing test.
function summarize(report, reportPath) {
  const cwd = process.cwd();
  const runDir = path.dirname(path.resolve(reportPath));
  const rel = (p) => (p ? path.relative(cwd, path.resolve(cwd, p)).split(path.sep).join('/') : p);
  const totals = { passed: 0, failed: 0, flaky: 0, skipped: 0 };
  // Keyed by file + title + project so --repeat-each runs collapse into one entry with counts, while
  // tests that share a title in different files stay apart.
  const byKey = new Map();
  const walk = (suite, titles) => {
    const here = suite.title && suite.title !== suite.file ? [...titles, suite.title] : titles;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const status = t.status; // expected | unexpected | flaky | skipped
        if (status === 'expected') totals.passed++;
        else if (status === 'unexpected') totals.failed++;
        else if (status === 'flaky') totals.flaky++;
        else if (status === 'skipped') totals.skipped++;
        const title = [...here, spec.title].filter(Boolean).join(' › ');
        const key = `${spec.file ?? ''}\u0000${title}\u0000${t.projectName ?? ''}`;
        let entry = byKey.get(key);
        if (!entry) {
          entry = {
            title,
            file: spec.file ? `${rel(path.resolve(report.config?.rootDir ?? cwd, spec.file))}:${spec.line ?? ''}` : undefined,
            project: t.projectName || undefined,
            runs: { passed: 0, failed: 0, flaky: 0, skipped: 0 },
          };
          byKey.set(key, entry);
        }
        entry.runs[{ expected: 'passed', unexpected: 'failed', flaky: 'flaky', skipped: 'skipped' }[status] ?? 'failed']++;
        if ((status !== 'unexpected' && status !== 'flaky') || entry.error !== undefined) continue;
        const results = t.results ?? [];
        const bad = results.filter((r) => r.status !== 'passed' && r.status !== 'skipped');
        const last = bad[bad.length - 1] ?? results[results.length - 1] ?? {};
        entry.error = firstLines(last.error?.message ?? last.errors?.[0]?.message ?? '');
        entry.errorLocation = last.error?.location ? `${rel(last.error.location.file)}:${last.error.location.line}` : undefined;
        const atts = (last.attachments ?? []).filter((a) => a.path);
        // capture-* attachments are the failure capture's files; they are listed under `capture`.
        entry.attachments = atts.filter((a) => !/^capture-/.test(a.name)).map((a) => ({ name: a.name, path: rel(a.path) }));
        const specFile = spec.file ? path.resolve(report.config?.rootDir ?? cwd, spec.file) : undefined;
        const capture = captureFor({ id: spec.id, title: spec.title, file: specFile, line: spec.line, project: t.projectName }, last, runDir, rel);
        if (capture) entry.capture = capture;
      }
    }
    for (const child of suite.suites ?? []) walk(child, here);
  };
  for (const s of report.suites ?? []) walk(s, []);
  const entries = [...byKey.values()];
  // Mixed pass/fail across repeats or retries counts as flaky, not failed.
  const isMixed = (e) => e.runs.flaky > 0 || (e.runs.failed > 0 && e.runs.passed > 0);
  const failures = entries.filter((e) => e.runs.failed > 0 && !isMixed(e));
  const flaky = entries.filter(isMixed);
  const errors = (report.errors ?? []).map((e) => firstLines(e.message ?? e.value ?? ''));
  return {
    ok: totals.failed === 0 && errors.length === 0,
    report: rel(reportPath),
    totals,
    errors,
    failures,
    flaky,
    capture: captureTotals([...failures, ...flaky]),
  };
}

// How many failures have a usable capture, and what is wrong with the rest.
function captureTotals(entries) {
  const withCapture = entries.filter((e) => e.capture);
  if (!withCapture.length) return undefined;
  const captured = withCapture.filter((e) => e.capture.status !== 'missing' && !e.capture.problems);
  const problems = withCapture
    .filter((e) => e.capture.problems)
    .map((e) => `${e.title}: ${e.capture.problems.join('; ')}`);
  if (!captured.length && withCapture.every((e) => e.capture.status === 'missing')) {
    problems.push('No failure was captured. Look for [amikoo-capture] lines in output.log.');
  }
  return { failures: withCapture.length, captured: captured.length, ...(problems.length ? { problems } : {}) };
}

if (has('--report')) {
  const p = opt('--report');
  let report;
  try {
    report = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (err) {
    fail(`Could not read report: ${err.message}`);
  }
  const s = summarize(report, p);
  writeStdout(JSON.stringify(s, null, 2) + '\n');
  process.exit(s.ok ? 0 : 1);
}

if (reporterArg) {
  fail(`${reporterArg} after -- is not accepted: the runner sets the reporters, and its JSON report is what the summary reads. Pass --replace-reporters to run only the runner's own reporters.`);
}

// Resolve the Playwright CLI from the project, not from the plugin folder.
const req = createRequire(path.join(process.cwd(), 'package.json'));
let cli = null;
for (const mod of ['@playwright/test', 'playwright']) {
  try {
    const pkgPath = req.resolve(`${mod}/package.json`);
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.playwright;
    if (bin) {
      cli = path.join(path.dirname(pkgPath), bin);
      break;
    }
  } catch {
    /* try next */
  }
}
if (!cli) fail('Playwright not found in this project. Run the amikoo-setup skill first.');

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.resolve(opt('--out', path.join('.amikoo', 'runs', stamp)));
fs.mkdirSync(outDir, { recursive: true });
const reportPath = path.join(outDir, 'report.json');
const logPath = path.join(outDir, 'output.log');

// `--reporter` on the CLI replaces the config's reporters, which would silence
// the reporters the project relies on. Instead, run
// through a throwaway config next to the project's config that imports it and
// appends a JSON reporter. Same folder, so every relative path resolves the same.
const CONFIG_NAMES = ['ts', 'js', 'mts', 'mjs', 'cts', 'cjs'].map((e) => `playwright.config.${e}`);
const userConfig = opt('--config')
  ? path.resolve(opt('--config'))
  : CONFIG_NAMES.map((n) => path.resolve(n)).find((p) => fs.existsSync(p));
if (opt('--config') && !fs.existsSync(userConfig)) fail(`Config not found: ${opt('--config')}`);

const WRAPPER_PREFIX = '.amikoo-run-';
function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM'; // exists, owned by another user
  }
}
function writeWrapper(configPath) {
  const dir = path.dirname(configPath);
  // Remove wrappers left behind by an interrupted run. A wrapper whose run is still going is kept:
  // its Playwright workers load it again when they start.
  for (const f of fs.readdirSync(dir)) {
    const m = f.startsWith(WRAPPER_PREFIX) && /^\.amikoo-run-(\d+)\.config\.ts$/.exec(f);
    if (m && !isRunning(Number(m[1]))) fs.rmSync(path.join(dir, f), { force: true });
  }
  const file = path.join(dir, `${WRAPPER_PREFIX}${process.pid}.config.ts`);
  fs.writeFileSync(
    file,
    `// Generated by Amikoo for one test run and deleted afterwards. Safe to remove.
import * as mod from './${path.basename(configPath)}';

const m: any = mod;
const base: any = m.default?.default ?? m.default ?? m;
const toList = (r: any): any[] => (!r ? [['list']] : typeof r === 'string' ? [[r]] : r);
export default {
  ...base,
  reporter: [
    ...toList(base.reporter),
    ['json', { outputFile: ${JSON.stringify(reportPath)} }],${capture ? `\n    [${JSON.stringify(CAPTURE_REPORTER)}],` : ''}
  ],
};
`,
  );
  return file;
}

const replaceReporters = has('--replace-reporters') || !userConfig;
const capture = !has('--no-capture') && fs.existsSync(CAPTURE_HOOK);
function buildArgs(configArg, replace) {
  const a = [cli, 'test', '--output', path.join(outDir, 'test-results'), '--trace', 'retain-on-failure'];
  if (replace) a.push(`--reporter=${['line', 'json', ...(capture ? [CAPTURE_REPORTER] : [])].join(',')}`);
  if (configArg) a.push('--config', configArg);
  if (opt('--grep')) a.push('--grep', opt('--grep'));
  if (opt('--repeat-each')) a.push('--repeat-each', opt('--repeat-each'));
  if (opt('--project')) a.push('--project', opt('--project'));
  if (has('--headed')) a.push('--headed');
  a.push(...extra);
  return a;
}

// The capture folder is made up front, so a failure that left no capture shows as missing in the
// summary, not as a run with the capture off.
if (capture) fs.mkdirSync(path.join(outDir, 'capture'), { recursive: true });

// The failure capture: a resolution hook preloaded into Playwright's processes gives the
// project's own `test` a fixture that records the page when a test fails. Nothing is installed in
// the project and none of its files change. See capture/SOURCE.md.
const captureEnv = capture
  ? {
      AMIKOO_CAPTURE: '1',
      AMIKOO_CAPTURE_DIR: path.join(outDir, 'capture'),
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require ${JSON.stringify(CAPTURE_HOOK)}`.trim(),
    }
  : {};

function play(args, replace) {
  // The env vars redirect every JSON reporter, so only set them when ours is the only one.
  const jsonEnv = replace ? { PLAYWRIGHT_JSON_OUTPUT_FILE: reportPath, PLAYWRIGHT_JSON_OUTPUT_NAME: reportPath } : {};
  const res = spawnSync(process.execPath, args, {
    cwd: process.cwd(),
    // The HTML reporter would otherwise serve the report and block on failure.
    env: { ...process.env, ...jsonEnv, ...captureEnv, PW_TEST_HTML_REPORT_OPEN: 'never', FORCE_COLOR: '0' },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  fs.appendFileSync(logPath, `$ node ${args.map((x) => (/\s/.test(x) ? JSON.stringify(x) : x)).join(' ')}\n\n${res.stdout ?? ''}${res.stderr ?? ''}\n`);
  return res;
}

let reporters = replaceReporters ? 'replaced' : 'kept';
let r;
if (replaceReporters) {
  r = play(buildArgs(userConfig, true), true);
} else {
  const wrapper = writeWrapper(userConfig);
  const cleanup = () => fs.rmSync(wrapper, { force: true });
  process.on('SIGINT', () => (cleanup(), process.exit(130)));
  process.on('SIGTERM', () => (cleanup(), process.exit(143)));
  try {
    r = play(buildArgs(wrapper, false), false);
  } finally {
    cleanup();
  }
  // If the wrapper itself couldn't load the config, fall back to replacing reporters.
  if (!fs.existsSync(reportPath) && `${r.stdout}${r.stderr}`.includes(path.basename(wrapper))) {
    reporters = 'replaced (wrapper config failed to load; project reporters did not run)';
    r = play(buildArgs(userConfig, true), true);
  }
}

let summary;
if (fs.existsSync(reportPath)) {
  try {
    summary = summarize(JSON.parse(fs.readFileSync(reportPath, 'utf8')), reportPath);
  } catch (err) {
    summary = { ok: false, error: `Could not parse report: ${err.message}` };
  }
} else {
  summary = { ok: false, error: 'Playwright wrote no report; see output.log (config error, webServer failure, or no tests matched).' };
}
// Test code edited since the last commit with no assertion-check snapshot taken before the edit.
// A repair that skipped the amikoo-triage assertion check shows up here; new tests don't need one.
function uncheckedTestEdits() {
  const g = spawnSync('git', ['diff', '--name-only', 'HEAD', '--'], { cwd: process.cwd(), encoding: 'utf8' });
  if (g.status !== 0) return null;
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: process.cwd(), encoding: 'utf8' }).stdout.trim();
  const TEST_CODE = /\.(spec|test)\.[cm]?[jt]sx?$|(^|\/)(tests?|e2e|playwright|__tests__)\/.*\.[cm]?[jt]sx?$/;
  // git prints repo-root paths with forward slashes; keep that form for git and output, and a
  // native project-relative path for the filesystem (git show rejects backslashes on Windows).
  const changed = g.stdout
    .split('\n')
    .filter((f) => f && TEST_CODE.test(f))
    .map((f) => ({ repoPath: f, local: path.relative(process.cwd(), path.join(top, f)) }))
    .filter(({ local }) => !local.startsWith('..') && fs.existsSync(local));
  if (!changed.length) return null;
  // Snapshots of each file's committed version: the edits since the commit came after them.
  const repairs = path.join('.amikoo', 'repairs');
  const snapshots = fs.existsSync(repairs) ? fs.readdirSync(repairs).map((id) => path.join(repairs, id)) : [];
  const committed = (repoPath) => spawnSync('git', ['show', `HEAD:${repoPath}`], { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).stdout;
  // Line endings aside: with core.autocrlf (Git for Windows' default) the working copy, and so the
  // snapshot, has CRLF while git show prints the committed LF.
  const lf = (s) => s.replace(/\r\n/g, '\n');
  const covered = ({ repoPath, local }) => {
    const head = lf(committed(repoPath));
    return snapshots.some((dir) => {
      const copy = path.join(dir, 'before', local);
      return fs.existsSync(copy) && lf(fs.readFileSync(copy, 'utf8')) === head;
    });
  };
  const files = changed.filter((c) => !covered(c)).map(({ local }) => local.split(path.sep).join('/'));
  return files.length
    ? { files, note: 'Test code changed since the last commit with no assertion-check snapshot taken before the edit. If these edits repair failing tests, run the amikoo-triage skill: snapshot, assertion check, triage file. New tests need no snapshot.' }
    : null;
}
const unchecked = has('--report') ? null : uncheckedTestEdits();

summary = {
  ...summary,
  ...(unchecked ? { uncheckedTestEdits: unchecked } : {}),
  reporters,
  ...(!capture ? { capture: { off: has('--no-capture') ? '--no-capture' : 'the capture runtime is missing from the plugin' } } : {}),
  exitCode: r.status,
  outDir: path.relative(process.cwd(), outDir).split(path.sep).join('/'),
  log: path.relative(process.cwd(), logPath).split(path.sep).join('/'),
  ...(r.error ? { spawnError: r.error.message } : {}),
  ...(!summary.ok && !summary.totals ? { logTail: stripAnsi((r.stdout ?? '') + (r.stderr ?? '')).slice(-1500) } : {}),
};
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
writeStdout(JSON.stringify(summary, null, 2) + '\n');
process.exit(summary.ok ? 0 : 1);

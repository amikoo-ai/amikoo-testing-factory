// Runs every project in e2e/projects through the plugin's runner (skills/amikoo-run-tests/scripts/
// run.mjs) in each mode, checks the result, and prints a table. Run e2e/setup.mjs first.
//
//   node e2e/matrix.mjs [--only <name substring>] [--node20 <folder holding a Node 20 `node`>]
//
// Modes:
//   hooks    module.registerHooks (Node 22.15+)
//   legacy   Module._resolveFilename + module.register, forced with AMIKOO_CAPTURE_LEGACY_HOOKS=1
//   control  --no-capture: must leave no capture of ours (the project runs exactly as it is set up)
//   node20   the legacy path, chosen by Node itself (with --node20)
//
// Every project has 5 tests: 2 pass and 3 fail on purpose (a renamed button, a changed error
// text, a missing tab). With capture on, each failure must have a complete, readable capture:
// both screenshots, failure_info.json with the failed locator, dom_elements.json with elements,
// a trace, and nothing synthetic. The page's real data-testid values must be kept.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runner = path.resolve(here, '..', '..', 'skills', 'amikoo-run-tests', 'scripts', 'run.mjs');
const arg = (n) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : null;
};
const node20 = arg('--node20');
const only = arg('--only');

// Markers of synthetic noise (made-up ids, attributes and styles). None may appear in a capture.
const SYNTHETIC = [
  ['data-testid', /^component-\d{1,4}$/],
  ['data-uid', /^u[a-z0-9]{8}$/],
  ['aria-describedby', /^desc_[a-z0-9]{7}$/],
  ['style', /text-rendering: optimizeLegibility !important/],
  ['data-hs-cos-type', /./],
];
// The one message the demo app logs (app/index.html).
const APP_LOG = 'demo gym: page loaded';

const projectsDir = path.join(here, 'projects');
if (!fs.existsSync(projectsDir)) {
  console.error('No test projects: run `npm run e2e:setup` first.');
  process.exit(2);
}
// The edge project has its own tests and checks: edge.mjs.
const projects = fs.readdirSync(projectsDir).filter((p) => !p.startsWith('edge') && (!only || p.includes(only))).sort();
const modes = [
  { name: 'hooks', args: [], env: {} },
  { name: 'legacy', args: [], env: { AMIKOO_CAPTURE_LEGACY_HOOKS: '1' } },
  { name: 'control', args: ['--no-capture'], env: {} },
  ...(node20 ? [{ name: 'node20', args: [], exe: path.join(node20, 'node'), env: { PATH: `${node20}${path.delimiter}${process.env.PATH}` } }] : []),
];

const readJson = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};

function check(mode, summary, cwd) {
  const problems = [];
  if (!summary?.totals) return [`no summary: ${summary?.error ?? 'runner failed'}`];
  const { passed, failed } = summary.totals;
  if (passed !== 2 || failed !== 3) problems.push(`expected 2 passed and 3 failed, got ${passed} and ${failed}`);
  const runDir = path.join(cwd, summary.outDir);
  const captureRoot = path.join(runDir, 'capture');

  if (mode === 'control') {
    if (fs.existsSync(captureRoot)) problems.push('capture/ exists in a control run');
    if (summary.failures.some((f) => f.capture)) problems.push('a failure has a capture in a control run');
  } else {
    if (summary.capture?.captured !== 3) problems.push(`captured ${summary.capture?.captured ?? 0} of 3: ${(summary.capture?.problems ?? []).join(' | ')}`);
    const dirs = fs.existsSync(captureRoot) ? fs.readdirSync(captureRoot) : [];
    if (dirs.length !== 3) problems.push(`${dirs.length} capture folders, expected 3 (one per failure, none for passed tests)`);
    let testIds = 0;
    for (const f of summary.failures) {
      const c = f.capture;
      if (!c || c.status !== 'complete') {
        problems.push(`${f.title}: capture ${c?.status ?? 'none'}`);
        continue;
      }
      if (!c.selector) problems.push(`${f.title}: failure_info.json has no selector`);
      if (!f.attachments?.some((a) => a.name === 'trace')) problems.push(`${f.title}: no trace`);
      // The console holds the app's own messages, nothing the capture logged in the page.
      const consoleLogs = readJson(path.join(cwd, c.failureInfo))?.consoleLogs ?? [];
      if (!consoleLogs.some((e) => e.text === APP_LOG)) problems.push(`${f.title}: the app's console message is missing from failure_info.json`);
      const foreign = consoleLogs.filter((e) => e.text !== APP_LOG && !e.text.startsWith('Failed to load resource'));
      if (foreign.length) problems.push(`${f.title}: ${foreign.length} console entries the app did not log, such as ${JSON.stringify(foreign[0].text.slice(0, 80))}`);
      const dom = readJson(path.join(cwd, c.domElements));
      if (!dom?.elements?.length) problems.push(`${f.title}: dom_elements.json has no elements`);
      for (const e of dom?.elements ?? []) {
        if ('is_decorative' in e) problems.push(`${f.title}: synthetic is_decorative`);
        for (const [attr, re] of SYNTHETIC) if (e.attributes?.[attr] && re.test(e.attributes[attr])) problems.push(`${f.title}: synthetic ${attr}`);
        if (e.attributes?.['data-testid']) testIds++;
      }
    }
    if (!testIds) problems.push("the app's real data-testid values are missing from dom_elements.json");
  }
  return [...new Set(problems)];
}

const rows = [];
for (const project of projects) {
  const cwd = path.join(projectsDir, project);
  for (const mode of modes) {
    const res = spawnSync(mode.exe ?? process.execPath, [runner, ...mode.args], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, ...mode.env },
      timeout: 300_000,
      maxBuffer: 64 * 1024 * 1024,
    });
    let summary = null;
    try {
      summary = JSON.parse(res.stdout);
    } catch {
      summary = { error: (res.stderr || res.stdout || '').slice(-500) };
    }
    const problems = check(mode.name, summary, cwd);
    rows.push({ project, mode: mode.name, problems });
    console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${project.padEnd(16)} ${mode.name.padEnd(8)}${problems.length ? '' : ` ${summary.outDir}`}`);
    for (const p of problems) console.log(`        - ${p}`);
  }
}
const bad = rows.filter((r) => r.problems.length);
console.log(`\n${rows.length - bad.length}/${rows.length} passed`);
process.exit(bad.length ? 1 : 0);

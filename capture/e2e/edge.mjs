// Runs the edge suite (e2e/edge/tests, set up with `node e2e/setup.mjs --edge`) through the
// plugin's runner and checks the cases the main matrix does not reach. Each test runs in two
// Playwright projects (chromium, chromium-2).
//
//   node e2e/edge.mjs [--project <name>] [--runner <run.mjs>]
//     --project: an edge project in e2e/projects (default `edge`; e.g. edge-pw160 from
//                `node e2e/setup.mjs --edge --pw 1.60.0 --suffix -pw160`)
//     --runner:  another copy of the plugin's run.mjs, to compare
//
// Checks:
//   cleanup     an afterEach that navigates away does not change the capture; typed values are kept,
//               password fields only as their length
//   closed      a page closed before the failure: failure_info.json keeps the test's own error
//   soft        two failed soft assertions: locator, location and error all name the first
//   limit       a page with more elements than the list holds is reported as truncated
//   override    a project `page` built from `browser` is still captured
//   loop        tests generated in a loop (same file and line) each get their own capture
//   missing     a failure without a page shows capture status `missing` even when nothing was captured
//   off         --no-capture says so in the summary
//   latest      the triage script reads the newest run, and says when it has no capture
//   same title  tests with one title in two files stay two summary entries, each with its own capture
//   reporter    a --reporter after -- is refused, so it cannot replace the runner's reporters
//   concurrent  a run leaves another live run's wrapper config alone, removes a dead run's, and two
//               runs started together on one project both finish
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (n) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : null;
};
const runner = path.resolve(arg('--runner') ?? path.join(here, '..', '..', 'skills', 'amikoo-run-tests', 'scripts', 'run.mjs'));
const triage = path.resolve(path.dirname(runner), '..', '..', 'amikoo-triage', 'scripts', 'capture.mjs');
const project = arg('--project') ?? 'edge';
const cwd = path.join(here, 'projects', project);
if (!fs.existsSync(cwd)) {
  console.error(`No ${project} project: run \`node e2e/setup.mjs --edge\` first.`);
  process.exit(2);
}

const readJson = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};
const run = (exe, args) => {
  const res = spawnSync(process.execPath, [exe, ...args], { cwd, encoding: 'utf8', timeout: 300_000, maxBuffer: 64 * 1024 * 1024 });
  try {
    return JSON.parse(res.stdout);
  } catch {
    return { error: (res.stderr || res.stdout || '').slice(-800) };
  }
};
const lineOf = (file, text) => fs.readFileSync(path.join(cwd, 'tests', file), 'utf8').split('\n').findIndex((l) => l.includes(text)) + 1;

const results = [];
function check(name, fn) {
  const problems = [];
  try {
    fn((ok, msg) => ok || problems.push(msg));
  } catch (e) {
    problems.push(`threw: ${e.message}`);
  }
  results.push({ name, problems });
  console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${name}`);
  for (const p of problems) console.log(`        - ${p}`);
}

// One run of everything that fails with a page.
const main = run(runner, ['--', '--grep-invert', 'EDGE api only|EDGE passes|EDGE slow pass']);
if (!main.failures) {
  console.error('The edge run produced no summary:', main.error ?? main);
  process.exit(1);
}
const failuresOf = (title) => main.failures.filter((f) => f.title === title);
const infoOf = (f) => (f.capture?.failureInfo ? readJson(path.join(cwd, f.capture.failureInfo)) : null);
const domOf = (f) => (f.capture?.domElements ? readJson(path.join(cwd, f.capture.domElements)) : null);
const eachProject = (title, expect, fn) => {
  const list = failuresOf(title);
  expect(list.length === 2, `${title}: ${list.length} failures, expected one per project (2)`);
  for (const f of list) fn(f, infoOf(f), (ok, msg) => expect(ok, `${title} [${f.project}]: ${msg}`));
};

check('cleanup: afterEach navigating away does not change the capture', (expect) =>
  eachProject('EDGE afterEach navigates away', expect, (f, fi, ok) => {
    ok(f.capture?.status === 'complete', `capture ${f.capture?.status}`);
    ok(fi && !String(fi.page?.url).startsWith('about:'), `captured page is ${fi?.page?.url}, not the page that failed`);
    ok(String(fi?.selector).includes('Log In'), `selector ${fi?.selector}`);
  }));

check('cleanup: typed values are captured', (expect) =>
  eachProject('EDGE afterEach navigates away', expect, (f, _fi, ok) => {
    const input = domOf(f)?.elements?.find((e) => e.attributes?.placeholder === 'you@example.com');
    ok(input?.attributes?.value === 'typed@example.com', `the email field's value is ${JSON.stringify(input?.attributes?.value)}`);
  }));

check('cleanup: password fields are masked', (expect) =>
  eachProject('EDGE afterEach navigates away', expect, (f, fi, ok) => {
    const dom = domOf(f);
    const field = dom?.elements?.find((e) => e.attributes?.type === 'password');
    ok(field?.attributes?.value === '[masked: 17 characters]', `the password field's value is ${JSON.stringify(field?.attributes?.value)}`);
    ok(!JSON.stringify([dom, fi]).includes('typed-secret-1234'), 'the password appears in dom_elements.json or failure_info.json');
  }));

check('closed: the test error survives failing capture calls', (expect) =>
  eachProject('EDGE page closed before the failure', expect, (f, fi, ok) => {
    ok(Boolean(fi), 'no failure_info.json');
    ok(String(fi?.error).includes('the original failure'), `error is ${JSON.stringify(fi?.error)}`);
    ok(String(fi?.location).startsWith('reporter.spec.ts:'), `location is ${fi?.location}`);
  }));

check('soft: locator, location and error belong to the first failed assertion', (expect) => {
  const line = lineOf('reporter.spec.ts', 'First missing text');
  eachProject('EDGE two soft assertions', expect, (f, fi, ok) => {
    ok(String(fi?.selector).includes('First missing text'), `selector ${fi?.selector}`);
    ok(fi?.location === `reporter.spec.ts:${line}`, `location ${fi?.location}, expected reporter.spec.ts:${line}`);
    ok(String(fi?.errorDetails?.message).includes('First missing text'), 'errorDetails.message is not the first assertion');
  });
});

check('limit: elements past the limit make the capture truncated', (expect) =>
  eachProject('EDGE more elements than the list holds', expect, (f, fi, ok) => {
    ok(f.capture?.status === 'truncated', `capture ${f.capture?.status}`);
    ok(fi?.capture?.elementsOmitted > 0, `elementsOmitted ${fi?.capture?.elementsOmitted}`);
    ok(domOf(f)?.metadata?.truncated === true, 'dom_elements.json metadata.truncated is not true');
    ok(/incomplete/.test(f.capture?.note ?? ''), 'the summary has no note about the incomplete list');
  }));

check('override: a page built from `browser` is captured', (expect) =>
  eachProject('EDGE page built from browser', expect, (f, fi, ok) => {
    ok(f.capture?.status === 'complete', `capture ${f.capture?.status}`);
    ok(String(fi?.selector).includes('Log In'), `selector ${fi?.selector}`);
  }));

check('loop: tests on the same line each get their own capture', (expect) => {
  for (const who of ['alpha', 'beta']) {
    eachProject(`EDGE loop ${who}`, expect, (f, fi, ok) => {
      ok(fi?.test?.title === `EDGE loop ${who}`, `capture belongs to ${fi?.test?.title}`);
      ok(fi?.test?.project === f.project, `capture belongs to project ${fi?.test?.project}`);
      ok(String(fi?.selector).includes(`Missing ${who}`), `selector ${fi?.selector}`);
    });
  }
});

check('missing: a failure without a page is reported as missing', (expect) => {
  const s = run(runner, ['--grep', 'EDGE api only']);
  expect(s.failures?.length === 2, `${s.failures?.length} failures, expected 2`);
  for (const f of s.failures ?? []) expect(f.capture?.status === 'missing', `[${f.project}] capture ${JSON.stringify(f.capture)}`);
  expect((s.capture?.problems ?? []).some((p) => /No failure was captured/.test(p)), 'the summary does not say nothing was captured');
});

check('off: --no-capture is named in the summary', (expect) => {
  const s = run(runner, ['--no-capture', '--grep', 'EDGE api only']);
  expect(s.capture?.off === '--no-capture', `summary capture is ${JSON.stringify(s.capture)}`);
});

check('latest: the triage script does not fall back to an older run', (expect) => {
  const s = run(runner, ['--grep', 'EDGE passes']);
  expect(s.ok === true, `the passing run did not pass: ${s.error ?? ''}`);
  const t = run(triage, []);
  expect(t.ok === false, `the triage script read ${t.count ?? 0} capture(s) from an older run`);
  expect(/every test passed/.test(t.error ?? ''), `its message is ${JSON.stringify(t.error)}`);
  const older = run(triage, [main.outDir]);
  expect(older.ok === true && older.count > 0, 'the triage script cannot read the older run when given its folder');
});

check('same title: tests with one title in two files stay apart', (expect) => {
  const list = failuresOf('EDGE same title in two files');
  expect(list.length === 4, `${list.length} failures, expected one per file per project (4)`);
  for (const which of ['a', 'b']) {
    const mine = list.filter((f) => String(f.file).includes(`same-title-${which}.spec.ts`));
    expect(mine.length === 2, `same-title-${which}.spec.ts: ${mine.length} failures, expected 2`);
    for (const f of mine) {
      expect(f.runs?.failed === 1, `[${f.project}] same-title-${which}: runs ${JSON.stringify(f.runs)}, expected 1 failed`);
      const sel = String(infoOf(f)?.selector);
      expect(sel.includes(`Missing in file ${which}`), `[${f.project}] same-title-${which}: capture selector ${sel}`);
    }
  }
});

check('reporter: a --reporter after -- is refused', (expect) => {
  for (const extra of [['--reporter=line'], ['--reporter', 'line']]) {
    const s = run(runner, ['--grep', 'EDGE passes', '--', ...extra]);
    expect(s.ok === false && /--reporter/.test(s.error ?? ''), `${extra.join(' ')}: ${JSON.stringify(s).slice(0, 300)}`);
    expect(!s.totals, `${extra.join(' ')}: the tests ran anyway`);
  }
});

check('concurrent: another live run keeps its wrapper config, a dead one is removed', (expect) => {
  const live = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)']);
  const dead = spawnSync(process.execPath, ['-e', 'process.pid']).pid;
  const wrapper = (pid) => path.join(cwd, `.amikoo-run-${pid}.config.ts`);
  try {
    fs.writeFileSync(wrapper(live.pid), 'export default {};\n');
    fs.writeFileSync(wrapper(dead), 'export default {};\n');
    const s = run(runner, ['--grep', 'EDGE passes']);
    expect(s.ok === true, `the run did not pass: ${s.error ?? ''}`);
    expect(fs.existsSync(wrapper(live.pid)), 'the wrapper of a live run was deleted');
    expect(!fs.existsSync(wrapper(dead)), 'the wrapper of a dead run was left behind');
  } finally {
    live.kill();
    for (const pid of [live.pid, dead]) fs.rmSync(wrapper(pid), { force: true });
  }
});

// Two real runs at once on one project; the second starts while the first's workers are starting.
const together = await Promise.all(
  [0, 700].map(
    (delay) =>
      new Promise((resolve) =>
        setTimeout(() => {
          const child = spawn(process.execPath, [runner, '--grep', 'EDGE slow pass', '--repeat-each', '2'], { cwd });
          let out = '';
          child.stdout.on('data', (d) => (out += d));
          child.on('close', () => {
            try {
              resolve(JSON.parse(out));
            } catch {
              resolve({ error: out.slice(-800) });
            }
          });
        }, delay),
      ),
  ),
);
check('concurrent: two runs started together on one project both pass', (expect) => {
  together.forEach((s, i) => {
    expect(s.ok === true, `run ${i + 1}: ${s.error ?? JSON.stringify(s.totals)} ${s.reporters ?? ''}`);
    expect(s.totals?.passed === 4, `run ${i + 1}: ${s.totals?.passed} passed, expected 4`);
    expect(s.reporters === 'kept', `run ${i + 1}: reporters ${s.reporters}`);
  });
  const left = fs.readdirSync(cwd).filter((f) => f.startsWith('.amikoo-run-'));
  expect(left.length === 0, `wrapper configs left behind: ${left.join(', ')}`);
});

const bad = results.filter((r) => r.problems.length);
console.log(`\n${results.length - bad.length}/${results.length} passed`);
process.exit(bad.length ? 1 : 0);

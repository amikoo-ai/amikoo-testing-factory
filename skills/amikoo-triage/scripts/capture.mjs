#!/usr/bin/env node
// Summarizes the failure capture that the amikoo-run-tests runner records for each failed test.
// Run from the root of the project under test.
//
//   node capture.mjs [path] [--test <title or file substring>] [--all-elements]
//
// [path] is a run folder (.amikoo/runs/<stamp>), its capture/ folder, or one test's capture
// folder. Defaults to the latest run under .amikoo/runs.
//
// For each capture: what failed (action, locator, error, location), the page (URL, title), console
// errors, failed network requests, the screenshots, and the page's elements at the failure. Each
// element's `i` is the number drawn on it in the numbered screenshot. By default only interactive
// elements are listed; --all-elements adds the text around them. Prints one JSON object and never
// modifies the capture.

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
const positional = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--test'].includes(argv[i - 1])));
const filter = opt('--test');
const allElements = argv.includes('--all-elements');
const MAX_ELEMENTS = 200;

function out(obj, code = 0) {
  writeStdout(JSON.stringify(obj, null, 2) + '\n');
  process.exit(code);
}
const rel = (p) => path.relative(process.cwd(), p).split(path.sep).join('/') || '.';
const readJson = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};

// The newest run, whether or not it has a capture: falling back to an older run would show
// another run's page as if it were the latest reproduction.
function latestRun() {
  const runs = path.resolve('.amikoo', 'runs');
  if (!fs.existsSync(runs)) return null;
  const dirs = fs.readdirSync(runs).filter((d) => fs.statSync(path.join(runs, d)).isDirectory()).sort();
  return dirs.length ? path.join(runs, dirs[dirs.length - 1]) : null;
}

// Why a run folder holds no capture, from its summary.json.
function noCaptureReason(runDir) {
  const summary = readJson(path.join(runDir, 'summary.json'));
  if (!summary) return 'it has no summary.json (the run may still be going, or was interrupted)';
  if (summary.capture?.off) return `the capture was off (${summary.capture.off})`;
  if (summary.totals && !summary.totals.failed && !summary.totals.flaky) return 'every test passed';
  if (!summary.totals) return `Playwright wrote no report: ${summary.error ?? 'see output.log'}`;
  return 'no failure was captured (see the run\'s summary.json and the [amikoo-capture] lines in output.log)';
}

const root = positional[0] ? path.resolve(positional[0]) : latestRun();
if (!root || !fs.existsSync(root)) {
  out({ ok: false, error: `No capture found${positional[0] ? ` at ${positional[0]}` : ' under .amikoo/runs'}. Run the failing test with the amikoo-run-tests skill first.` }, 2);
}
const hasCapture = (runDir) => {
  const dir = path.join(runDir, 'capture');
  return fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
};
if (!positional[0] && !hasCapture(root)) {
  out({
    ok: false,
    run: rel(root),
    error: `The latest run (${rel(root)}) has no capture: ${noCaptureReason(root)}. Pass a run folder to read an older run.`,
  }, 1);
}

// One capture folder holds failure_info.json; a run folder holds them under capture/.
function findCaptures(dir, depth = 3, found = []) {
  if (depth < 0 || !fs.statSync(dir).isDirectory()) return found;
  if (fs.existsSync(path.join(dir, 'failure_info.json'))) return found.push(dir), found;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() && e.name !== 'node_modules' && e.name !== 'test-results') findCaptures(path.join(dir, e.name), depth - 1, found);
  }
  return found;
}

let captures = findCaptures(root).map((dir) => ({ dir, data: readJson(path.join(dir, 'failure_info.json')) })).filter((c) => c.data);
if (filter) {
  const f = filter.toLowerCase();
  captures = captures.filter(({ data }) =>
    [data.test?.title, (data.test?.titlePath ?? []).join(' › '), data.test?.file, data.location].some((v) => String(v ?? '').toLowerCase().includes(f)),
  );
}
if (!captures.length) out({ ok: false, error: `No capture found under ${rel(root)}${filter ? ` for "${filter}"` : ''}.` }, 1);

// The attributes that identify an element to a locator; the rest (classes, styles) is noise here.
const KEEP = ['id', 'name', 'type', 'role', 'aria-label', 'placeholder', 'data-testid', 'data-test', 'data-cy', 'href', 'title', 'alt', 'value', 'for', 'aria-expanded', 'aria-selected', 'aria-checked', 'disabled', 'checked'];

function compact(el) {
  const attrs = {};
  for (const k of KEEP) {
    const v = el.attributes?.[k];
    if (v !== undefined && v !== '') attrs[k] = String(v).slice(0, 120);
  }
  const text = String(el.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
  return { i: el.highlight_index, tag: el.tag, ...(text ? { text } : {}), ...(Object.keys(attrs).length ? { attrs } : {}), ...(el.is_interactive ? {} : { interactive: false }) };
}

const file = (dir, name) => (fs.existsSync(path.join(dir, name)) ? rel(path.join(dir, name)) : undefined);

const results = captures.map(({ dir, data }) => {
  // titlePath starts with the project name and the file name; keep describe blocks and the test title.
  const fileBase = path.basename(String(data.test?.file ?? ''));
  const titlePath = (data.test?.titlePath ?? []).filter((t) => t && t !== fileBase && !(fileBase && fileBase.endsWith(t)));
  const dom = readJson(path.join(dir, 'dom_elements.json'));
  const all = dom?.elements ?? [];
  const listed = (allElements ? all : all.filter((e) => e.is_interactive)).slice(0, MAX_ELEMENTS);
  return {
    test: {
      title: titlePath.join(' › ') || data.test?.title,
      file: data.test?.file ? rel(path.resolve(data.test.file)) : undefined,
      line: data.test?.line ?? undefined,
      project: data.test?.project || undefined,
      retry: data.test?.retry || undefined,
    },
    location: data.location || undefined,
    action: data.action || undefined,
    selector: data.selector || data.selectorDetails?.raw || undefined,
    error: String(data.error ?? '').split('\n')[0],
    context: String(data.context ?? '').split('\n').slice(0, 8).join('\n'),
    timeout: data.errorDetails?.isTimeout ? data.errorDetails.timeoutMs : undefined,
    page: data.page ? { url: data.page.url, title: data.page.title } : undefined,
    consoleErrors: (data.consoleErrors ?? []).slice(0, 10).map((e) => String(e.text).slice(0, 300)),
    networkFailures: (data.networkFailures ?? []).slice(0, 10).map((n) => `${n.method} ${n.url} → ${n.status} ${n.statusText ?? ''}`.trim()),
    capture: {
      status: data.capture?.status,
      ...(data.capture?.status === 'truncated'
        ? {
            note: 'The element list is incomplete' +
              (data.capture.elementsOmitted ? ` (${data.capture.elementsOmitted} elements past the limit were left out)` : ' (the page walk ran out of time)') +
              ': an element missing from it may still be on the page. Check the screenshots before calling it missing.',
          }
        : {}),
      screenshot: file(dir, 'failure_screenshot.png'),
      screenshotPlain: file(dir, 'failure_screenshot_plain.png'),
      domElements: file(dir, 'dom_elements.json'),
    },
    elements: {
      total: all.length,
      interactive: all.filter((e) => e.is_interactive).length,
      listed: listed.length,
      ...(listed.length < (allElements ? all.length : all.filter((e) => e.is_interactive).length) ? { truncatedAt: MAX_ELEMENTS } : {}),
      items: listed.map(compact),
    },
    source: rel(dir),
  };
});

out({ ok: true, count: results.length, captures: results });

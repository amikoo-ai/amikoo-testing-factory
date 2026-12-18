// Finds and checks the failure capture of one failed test attempt. Used by run.mjs.
//
// The capture (see capture/SOURCE.md) writes one folder per failed attempt:
//   <run folder>/capture/<title slug>-<test id>[-retryN]/
//     failure_info.json            what failed: action, locator, error, location, page, console, network
//     dom_elements.json            the page's elements at the failure, each with a highlight_index
//     failure_screenshot.png       the page with those elements boxed and numbered
//     failure_screenshot_plain.png the same page without the boxes
// It also attaches them to the test as capture-*, which Playwright copies under test-results/.

import fs from 'node:fs';
import path from 'node:path';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const readJson = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};

// The folder is named <slug>-<test id>[-retryN], and its failure_info.json records the test id.
// Found, most exact first, by:
//   1. the test id in this attempt's own attached copy of failure_info.json;
//   2. the report's spec id (each project's own test id on current Playwright; older JSON reports
//      may give one spec for all projects, with the first project's id);
//   3. the test's identity: title, full file path, line, project and retry. Used only when exactly
//      one folder matches: tests generated in a loop share a file and line, and a guess could hand
//      triage another test's page.
function findOwnDir(root, spec, retry, attachedInfo) {
  if (!fs.existsSync(root)) return null;
  const dirs = fs.readdirSync(root);
  const recorded = (d) => readJson(path.join(root, d, 'failure_info.json'))?.test;
  const retrySuffix = retry ? `-retry${retry}` : '';
  const byId = (id) => {
    if (!id) return null;
    return dirs.find((d) => {
      if (!d.endsWith(`-${id}${retrySuffix}`)) return false;
      const t = recorded(d);
      return Boolean(t) && (t.retry ?? 0) === retry && (t.project ?? '') === (spec.project ?? '') &&
        (t.testId === undefined || t.testId === id);
    }) ?? null;
  };
  const found = byId(attachedInfo?.test?.testId) ?? byId(spec.id);
  if (found) return found;
  const same = (a, b) => Boolean(a) && Boolean(b) && path.resolve(String(a)) === path.resolve(String(b));
  const matches = dirs.filter((d) => {
    const t = recorded(d);
    return Boolean(t) && (t.retry ?? 0) === retry && (t.project ?? '') === (spec.project ?? '') &&
      t.line === spec.line && t.title === spec.title && same(t.file, spec.file);
  });
  return matches.length === 1 ? matches[0] : null;
}

function isPng(p) {
  try {
    const fd = fs.openSync(p, 'r');
    const b = Buffer.alloc(8);
    fs.readSync(fd, b, 0, 8, 0);
    fs.closeSync(fd);
    return b.equals(PNG) && fs.statSync(p).size > 1000;
  } catch {
    return false;
  }
}

// spec: { id, title, file (absolute), line, project } of a test in the JSON report; result: the
// failed attempt; runDir: the run folder. Returns null when the run had no capture folder at all
// (capture off: run.mjs creates the folder whenever the capture is on).
export function captureFor(spec, result, runDir, rel) {
  const root = path.join(runDir, 'capture');
  const atts = Object.fromEntries((result.attachments ?? []).filter((a) => a.path).map((a) => [a.name, a.path]));
  const attachedInfo = atts['capture-failure_info.json'] ? readJson(atts['capture-failure_info.json']) : null;
  const dir = findOwnDir(root, spec, result.retry ?? 0, attachedInfo);
  // The capture's own folder first; Playwright's attachment copies as the fallback.
  const file = (name, att) => {
    const own = dir && path.join(root, dir, name);
    if (own && fs.existsSync(own)) return own;
    return atts[att] && fs.existsSync(atts[att]) ? atts[att] : null;
  };
  const failureInfo = file('failure_info.json', 'capture-failure_info.json');
  const domElements = file('dom_elements.json', 'capture-dom_elements.json');
  const screenshot = file('failure_screenshot.png', 'capture-failure_screenshot.png');
  const screenshotPlain = file('failure_screenshot_plain.png', 'capture-failure_screenshot_plain.png');
  if (!fs.existsSync(root) && !failureInfo) return null;
  if (!failureInfo && !domElements && !screenshotPlain) {
    // A test that never opened a page (an API test, a failure in beforeAll or in a worker fixture)
    // has nothing to capture. So does a run where the capture did not load.
    return {
      status: 'missing',
      note: 'No capture: the test failed without an open browser page (API test, or a setup or fixture error), or the capture did not load (look for [amikoo-capture] lines in output.log).',
    };
  }

  const problems = [];
  const fi = failureInfo && readJson(failureInfo);
  if (!fi) problems.push('failure_info.json missing or unreadable');
  else if (!fi._enrichedByReporter) problems.push('failure_info.json lacks the failing step (capture reporter did not run)');
  const status = fi?.capture?.status ?? 'missing';

  let elements = null;
  let interactive = null;
  let url = fi?.page?.url ?? null;
  // A capture cut short by its time budget (a frozen page) keeps only failure_info.json and the
  // plain screenshot; that is its documented fallback, not a broken capture.
  if (status !== 'partial') {
    const dom = domElements && readJson(domElements);
    if (!dom || !Array.isArray(dom.elements)) problems.push('dom_elements.json missing or unreadable');
    else {
      elements = dom.elements.length;
      interactive = dom.elements.filter((e) => e.is_interactive).length;
      url = dom.metadata?.url ?? url;
    }
    if (!screenshot || !isPng(screenshot)) problems.push('failure_screenshot.png missing or not an image');
  }
  if (!screenshotPlain || !isPng(screenshotPlain)) problems.push('failure_screenshot_plain.png missing or not an image');

  return {
    status, // complete | truncated (huge page: element list cut at its budget) | partial | missing
    dir: dir ? rel(path.join(root, dir)) : failureInfo ? rel(path.dirname(failureInfo)) : null,
    failureInfo: failureInfo && rel(failureInfo),
    domElements: domElements && rel(domElements),
    screenshot: screenshot && rel(screenshot),
    screenshotPlain: screenshotPlain && rel(screenshotPlain),
    elements,
    interactive,
    url,
    selector: fi?.selector || undefined,
    ...(status === 'truncated'
      ? {
          note: `The element list is incomplete (${fi?.capture?.elementsOmitted ? `${fi.capture.elementsOmitted} elements past the limit left out` : 'the page walk ran out of time'}): an element missing from it may still be on the page.`,
        }
      : {}),
    ...(elements === 0 ? { note: 'The page had no elements at the failure (blank page, redirect or error screen).' } : {}),
    ...(problems.length ? { problems } : {}),
  };
}

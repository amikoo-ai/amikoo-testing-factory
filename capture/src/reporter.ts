// Playwright reporter: once a failed test ends, rewrite its failure_info.json with what only the
// finished result knows: the failing step's selector, action and location (the page object's line,
// not the test's), and every error, in the shape repair reads. run.mjs adds it with --reporter; it
// never fails the run.
import fs from 'fs';
import path from 'path';
import type { Reporter, TestCase, TestResult, TestStep, TestError } from '@playwright/test/reporter';
import { resolveOutputDir } from './capture.js';

const ATTACHMENT = 'capture-failure_info.json';

// The failed Playwright call (an action, pw:api, or an assertion, expect) behind the test's failure.
// Calls made after the test function ("After Hooks": afterEach, fixture teardown and the capture's
// own page calls) do not stand for it: on a closed or crashed page the capture's evaluate and
// screenshot fail too, and would otherwise replace the test's error. The first test error is the
// failure (the first failed soft assertion, when there are several), so the step that threw it wins;
// then the last failed call in the test itself; then the last failed call anywhere, for a test that
// only failed in its cleanup.
function findFailingStep(steps: TestStep[], errors: TestError[]): TestStep | null {
  const failed: Array<{ step: TestStep; cleanup: boolean }> = [];
  const walk = (list: TestStep[], cleanup: boolean) => {
    for (const step of list) {
      const inCleanup = cleanup || (step.category === 'hook' && step.title === 'After Hooks');
      if ((step.category === 'pw:api' || step.category === 'expect') && step.error) failed.push({ step, cleanup: inCleanup });
      if (step.steps?.length) walk(step.steps, inCleanup);
    }
  };
  walk(steps, false);
  const first = errors[0]?.message ? normalizeError(errors[0].message) : '';
  const threw = first ? failed.filter((f) => normalizeError(f.step.error?.message ?? '') === first) : [];
  const inTest = failed.filter((f) => !f.cleanup);
  const pick = threw.at(-1) ?? inTest.at(-1) ?? failed.at(-1);
  return pick?.step ?? null;
}

const normalizeError = (msg: string): string => stripAnsi(msg).trim();

// Step titles come in two shapes: the old API form ("locator.click(...)", "page.goto(...)",
// "expect(locator).toBeVisible") and, since Playwright 1.5x, a readable one ("Click getByRole(...)",
// "Fill \"x\" locator(...)", "Expect \"toBeVisible\" getByText(...)", "Navigate to \"/\"").
const READABLE_ACTIONS: Record<string, string> = {
  'navigate to': 'goto', 'select option': 'selectOption', 'set input files': 'setInputFiles',
  'double click': 'dblclick', 'wait for': 'waitFor', 'scroll into view': 'scrollIntoViewIfNeeded',
  'select text': 'selectText', 'dispatch event': 'dispatchEvent', 'set checked': 'setChecked',
  'press sequentially': 'pressSequentially', 'clear': 'clear', 'type': 'type', 'tap': 'tap',
  'click': 'click', 'fill': 'fill', 'press': 'press', 'check': 'check', 'uncheck': 'uncheck',
  'hover': 'hover', 'focus': 'focus', 'blur': 'blur', 'reload': 'reload', 'screenshot': 'screenshot',
};

function extractActionFromStepTitle(title: string): string {
  const locatorMatch = title.match(/^(?:locator|page|frame)\.(\w+)/);
  if (locatorMatch) return locatorMatch[1];
  const expectMatch = title.match(/expect\(.+?\)\.(?:not\.)?(\w+)/) ?? title.match(/^Expect "(\w+)"/);
  if (expectMatch) return expectMatch[1];
  const lower = title.toLowerCase();
  for (const phrase of Object.keys(READABLE_ACTIONS).sort((a, b) => b.length - a.length)) {
    if (lower === phrase || lower.startsWith(phrase + ' ')) return READABLE_ACTIONS[phrase];
  }
  return '';
}

// A locator expression starts at one of these calls and runs, parentheses and quotes balanced,
// through any chain: locator('#list').getByRole('row', { name: /Ann/ }).first()
const LOCATOR_START = /(?:^|[^\w.$])((?:page\.|frame\.)?(?:locator|getBy(?:Role|Text|TestId|Label|Placeholder|AltText|Title)|frameLocator|internal:[\w-]+)\s*\()/;

function readBalancedLocator(text: string): string {
  const m = LOCATOR_START.exec(text);
  if (!m) return '';
  const start = m.index + m[0].length - m[1].length;
  let i = start;
  let depth = 0;
  let quote: string | null = null;
  let inRegex = false;
  let end = -1;
  for (; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (inRegex) {
      if (c === '\\') { i++; continue; }
      if (c === '/') inRegex = false;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '/' && depth > 0 && /[(,:\s]/.test(text[i - 1] ?? '')) { inRegex = true; continue; }
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) {
        end = i + 1;
        // Continue through a chained call: .first(), .nth(2), .getByRole(...), .filter({...})
        const chain = /^\.\w+\s*\(/.exec(text.slice(end));
        if (chain) { i = end + chain[0].length - 1; depth = 1; continue; }
        break;
      }
    } else if (c === '\n' && depth === 0) break;
  }
  return end > 0 ? text.slice(start, end) : '';
}

// The locator comes from the failing step first, so it always belongs to the same failure as the
// action, location and error; the other test errors are only a fallback.
function extractSelectorFromStep(step: TestStep | null, errors: TestError[]): string {
  const fromErrorText = (message: string): string => {
    // The error says exactly what Playwright waited for: "waiting for <locator>", "Locator: <locator>".
    for (const line of stripAnsi(message).split('\n')) {
      const m = /(?:waiting for|^\s*Locator:)\s+(.*)$/.exec(line);
      if (!m) continue;
      const found = readBalancedLocator(m[1]);
      if (found) return found;
    }
    return '';
  };
  if (step) {
    // 1. The failing step's error, then its title: "Click getByRole('button', { name: 'Log In' })"
    const found = fromErrorText(step.error?.message ?? '') || readBalancedLocator(stripAnsi(step.title));
    if (found) return found;
  }
  // 2. What the test errors say Playwright waited for.
  for (const err of errors) {
    const found = fromErrorText(err.message ?? '');
    if (found) return found;
  }
  // 3. Any locator anywhere in the error text.
  for (const err of errors) {
    const found = readBalancedLocator(stripAnsi(err.message ?? ''));
    if (found) return found;
  }
  return '';
}

function buildPwConsole(errors: TestError[]): string {
  const parts: string[] = [];
  for (const err of errors) {
    if (err.message) parts.push(stripAnsi(err.message));
    if (err.snippet) parts.push(stripAnsi(err.snippet));
  }
  return parts.join('\n\n') || '';
}

function stripAnsi(str: string): string {
  return str.replace(/\u001b\[[0-9;]*m/g, '');
}

function formatLocation(loc: { file: string; line: number; column: number }): string {
  return `${path.basename(loc.file)}:${loc.line}`;
}

// method: the first call of the expression; value: its first argument, unquoted when it is a string
// (the CSS/XPath of locator('...'), the role of getByRole('button', ...), the text of getByText('...')).
function selectorDetailsFor(selector: string): { raw: string; method: string; value: string } {
  const m = /^(?:page\.|frame\.)?([\w:-]+)\s*\(\s*(?:(['"`])((?:\\.|(?!\2).)*)\2)?/.exec(selector);
  const method = m?.[1] ?? 'locator';
  const value = m?.[3] !== undefined ? m[3].replace(/\\(['"`])/g, '$1') : selector;
  return { raw: selector, method, value };
}

function extractTimeoutMs(msg: string): number | null {
  if (!/timeout/i.test(msg)) return null;
  const match = msg.match(/(\d+)\s*ms/);
  return match ? parseInt(match[1], 10) : null;
}

// Every copy of this attempt's failure_info.json: Playwright's attached copy and our own capture
// folder's. Both are keyed by test id and retry, so neither can belong to another test.
function findFailureInfoPaths(test: TestCase, result: TestResult): string[] {
  const paths: string[] = [];
  const attached = result.attachments.find((a) => a.name === ATTACHMENT && a.path && fs.existsSync(a.path));
  if (attached?.path) paths.push(attached.path);
  const own = path.resolve(
    resolveOutputDir({ title: test.title, testId: test.id, retry: result.retry } as any),
    'failure_info.json'
  );
  if (own !== attached?.path && fs.existsSync(own)) paths.push(own);
  return paths;
}

export function enrichFailureInfo(test: TestCase, result: TestResult): void {
  const failureInfoPaths = findFailureInfoPaths(test, result);
  if (failureInfoPaths.length === 0) return;

  let existing: Record<string, unknown>;
  try {
    existing = JSON.parse(fs.readFileSync(failureInfoPaths[0], 'utf8'));
  } catch {
    return;
  }

  const errors = result.errors;
  const failingStep = findFailingStep(result.steps, errors);
  const selector = extractSelectorFromStep(failingStep, errors);
  const action = failingStep ? extractActionFromStepTitle(failingStep.title) : '';

  const stepError = failingStep?.error?.message ? stripAnsi(failingStep.error.message) : null;
  const primaryError = errors[0]?.message ? stripAnsi(errors[0].message) : '';
  const error = stepError ?? primaryError;
  const errorFirstLine = error.split('\n')[0];

  let location = '';
  if (failingStep?.location) {
    location = formatLocation(failingStep.location);
  } else {
    for (const err of errors) {
      if (err.location) {
        location = formatLocation(err.location);
        break;
      }
    }
  }

  const context = errors.map((e) => stripAnsi(e.message ?? '')).filter(Boolean).join('\n\n');
  const pw_console = buildPwConsole(errors);
  const selectorDetails = selector ? selectorDetailsFor(selector) : null;

  const enrichedErrors = errors.map((err) => {
    const msg = stripAnsi(err.message ?? '');
    return {
      message: msg,
      stack: stripAnsi(err.stack ?? ''),
      pw_console: err.snippet ? stripAnsi(err.snippet) : null,
      isTimeout: /timeout/i.test(msg),
      timeoutMs: extractTimeoutMs(msg),
      causes: [],
    };
  });

  // The test error that is the failing step's own, for its stack.
  const stepTestError = stepError
    ? errors.find((e) => normalizeError(e.message ?? '') === normalizeError(stepError)) ?? errors[0]
    : errors[0];
  const errorDetails = {
    message: error,
    stack: stepTestError?.stack ? stripAnsi(stepTestError.stack) : '',
    isTimeout: /timeout/i.test(error),
    timeoutMs: extractTimeoutMs(error),
    causes: (existing.errorDetails as Record<string, unknown>)?.causes ?? [],
  };

  const merged = {
    ...existing,
    selector,
    action: action || ((existing.action as string) ?? ''),
    error: errorFirstLine,
    location,
    context,
    pw_console,
    selectorDetails,
    errorDetails,
    errors: enrichedErrors,
    _version: 3,
    _enrichedByReporter: true,
  };

  const text = JSON.stringify(merged, null, 2);
  for (const p of failureInfoPaths) fs.writeFileSync(p, text);
}

class CaptureReporter implements Reporter {
  onTestEnd(test: TestCase, result: TestResult) {
    if (result.status !== 'failed' && result.status !== 'timedOut') return;
    try {
      enrichFailureInfo(test, result);
    } catch (e) {
      console.error('[amikoo-capture] could not enrich failure_info.json:', e);
    }
  }

  printsToStdio() {
    return false;
  }
}

export default CaptureReporter;

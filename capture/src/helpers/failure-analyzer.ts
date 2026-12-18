import fs from 'fs';
import path from 'path';
import type { Page, TestInfo } from '@playwright/test';

// ─── Exported Interfaces ───────────────────────────────────────────────────

export interface ConsoleEntry {
  type: string;
  text: string;
  timestamp: string;
  location?: { url?: string; lineNumber?: number; columnNumber?: number };
}

export interface NetworkFailure {
  url: string;
  method: string;
  status: number;
  statusText: string;
  resourceType: string;
  timestamp: string;
}

export interface FailureSelector {
  raw: string;
  method: string;
  value: string;
}

export interface ErrorCause {
  message: string;
  stack: string;
}

export interface ErrorEntry {
  message: string;
  stack: string;
  pw_console: string | null;
  isTimeout: boolean;
  timeoutMs: number | null;
  causes: ErrorCause[];
}

export interface FailureAnalysis {
  // Backward-compatible original 5 fields
  selector: string;
  action: string;
  error: string;
  location: string;
  context: string;
  pw_console: string | null;

  // Enriched fields (v2+)
  test: {
    // Playwright's test id: unique per test and project. The capture folder ends with it.
    testId: string;
    title: string;
    titlePath: string[];
    file: string;
    line: number | null;
    project: string;
    retries: number;
    retry: number;
    duration: number;
    status: string | undefined;
    expectedStatus: string;
    tags: string[];
  };
  page: {
    url: string;
    title: string | null;
    viewport: { width: number; height: number } | null;
  };
  selectorDetails: FailureSelector | null;
  consoleLogs: ConsoleEntry[];
  consoleErrors: ConsoleEntry[];
  networkFailures: NetworkFailure[];
  errorDetails: {
    message: string;
    stack: string;
    isTimeout: boolean;
    timeoutMs: number | null;
    causes: ErrorCause[];
  };
  errors: ErrorEntry[];
  timing: {
    testStart: string;
    failureCapture: string;
    duration: number;
  };
  // How the DOM capture went
  capture?: CaptureStatus;
  _version: 3;
}

// ─── Page Listener Setup ───────────────────────────────────────────────────

export function setupPageListeners(page: Page): {
  consoleLogs: ConsoleEntry[];
  networkFailures: NetworkFailure[];
} {
  const consoleLogs: ConsoleEntry[] = [];
  const networkFailures: NetworkFailure[] = [];
  const MAX_CONSOLE_ENTRIES = 500;

  page.on('console', (msg) => {
    if (consoleLogs.length >= MAX_CONSOLE_ENTRIES) return;
    const loc = msg.location();
    consoleLogs.push({
      type: msg.type(),
      text: msg.text(),
      timestamp: new Date().toISOString(),
      location: {
        url: loc.url,
        lineNumber: loc.lineNumber,
        columnNumber: loc.columnNumber,
      },
    });
  });

  page.on('pageerror', (err) => {
    if (consoleLogs.length >= MAX_CONSOLE_ENTRIES) return;
    consoleLogs.push({
      type: 'pageerror',
      text: err.message,
      timestamp: new Date().toISOString(),
    });
  });

  page.on('response', (response) => {
    if (response.status() >= 400) {
      networkFailures.push({
        url: response.url(),
        method: response.request().method(),
        status: response.status(),
        statusText: response.statusText(),
        resourceType: response.request().resourceType(),
        timestamp: new Date().toISOString(),
      });
    }
  });

  page.on('requestfailed', (request) => {
    networkFailures.push({
      url: request.url(),
      method: request.method(),
      status: 0,
      statusText: request.failure()?.errorText ?? 'Request failed',
      resourceType: request.resourceType(),
      timestamp: new Date().toISOString(),
    });
  });

  return { consoleLogs, networkFailures };
}

// ─── Failure Analysis ──────────────────────────────────────────────────────

// How the DOM capture behind this failure_info.json went. `complete` = DOM JSON + both screenshots;
// `truncated` = same, but the element list is incomplete: the page walk hit its time budget
// (walkTruncated) or the page had more elements than the list holds (elementsOmitted);
// `partial` = the capture ran out of budget or errored at `stage`, and only a plain screenshot
// (if any) and this file were saved.
export interface CaptureStatus {
  status: 'complete' | 'truncated' | 'partial';
  stage?: string;
  durationMs: number;
  budgetMs: number;
  walkedNodes?: number;
  elements?: number;
  walkTruncated?: boolean;
  elementsOmitted?: number;
}

// page.title() needs a live renderer; a frozen page must not hold the whole capture.
const PAGE_TITLE_TIMEOUT_MS = 1_500;

export async function analyzeFailure(
  page: Page,
  testInfo: TestInfo,
  consoleLogs: ConsoleEntry[],
  networkFailures: NetworkFailure[],
  artifacts: { jsonPath: string; screenshotPath: string; failureInfoPath: string },
  capture?: CaptureStatus
): Promise<FailureAnalysis> {
  const error = (testInfo.error ?? testInfo.errors?.[0] ?? {}) as { message?: string; stack?: string };
  const errorMessage = stripAnsi(error.message ?? '');
  const errorStack = stripAnsi(error.stack ?? '');

  const now = new Date();
  const duration = testInfo.duration ?? 0;
  const testStart = new Date(now.getTime() - duration).toISOString();
  const failureCapture = now.toISOString();

  // Collect all error messages and stacks for broader searching
  const allErrors = testInfo.errors ?? [];
  const allMessages = allErrors
    .map((e) => stripAnsi((e as { message?: string }).message ?? ''))
    .filter(Boolean);
  const allStacks = allErrors
    .map((e) => stripAnsi((e as { stack?: string }).stack ?? ''))
    .filter(Boolean);
  const combinedText = [errorMessage, errorStack, ...allMessages, ...allStacks].join('\n');

  // Original 5 fields (backward compat) — search message + stack + all errors
  const selector = extractSelector(combinedText);
  const action = extractAction(combinedText);
  const errorFirstLine = errorMessage.split('\n')[0];
  const location = extractLocation(errorStack, testInfo, allStacks);
  const context = allMessages.length > 1 ? allMessages.join('\n\n') : errorMessage;

  // Page state
  let pageTitle: string | null = null;
  let titleTimer: NodeJS.Timeout | undefined;
  try {
    pageTitle = await Promise.race([
      page.title(),
      new Promise<null>((resolve) => { titleTimer = setTimeout(() => resolve(null), PAGE_TITLE_TIMEOUT_MS); }),
    ]);
  } catch {
    // page may be closed
  } finally {
    clearTimeout(titleTimer);
  }

  // Timeout detection
  const isTimeout = /timeout/i.test(errorMessage);
  const timeoutMs = extractTimeoutMs(errorMessage);

  // Snippet & cause chain for primary error
  const snippet = generateSnippet(errorStack, testInfo, consoleLogs, allStacks);
  const causes = extractCauseChain(error);

  // Build errors array from all test errors
  const rawErrors = testInfo.errors ?? [];
  const errors: ErrorEntry[] = rawErrors.map((err) => {
    const msg = stripAnsi((err as { message?: string }).message ?? '');
    const stk = stripAnsi((err as { stack?: string }).stack ?? '');
    return {
      message: msg,
      stack: stk,
      pw_console: generateSnippet(stk, testInfo, consoleLogs),
      isTimeout: /timeout/i.test(msg),
      timeoutMs: extractTimeoutMs(msg),
      causes: extractCauseChain(err),
    };
  });

  const analysis: FailureAnalysis = {
    // Backward-compatible
    selector,
    action,
    error: errorFirstLine,
    location,
    context,
    pw_console: snippet,

    // v3 enriched
    test: {
      testId: testInfo.testId,
      title: testInfo.title,
      titlePath: testInfo.titlePath,
      file: testInfo.file,
      line: (testInfo as unknown as { line?: number }).line ?? null,
      project: testInfo.project.name,
      retries: testInfo.project.retries,
      retry: testInfo.retry,
      duration,
      status: testInfo.status,
      expectedStatus: testInfo.expectedStatus,
      tags: (testInfo as unknown as { tags?: string[] }).tags ?? [],
    },
    page: {
      url: page.url(),
      title: pageTitle,
      viewport: page.viewportSize(),
    },
    selectorDetails: extractSelectorDetails(combinedText),
    consoleLogs,
    consoleErrors: consoleLogs.filter(
      (e) => e.type === 'error' || e.type === 'pageerror'
    ),
    networkFailures,
    errorDetails: {
      message: errorMessage,
      stack: errorStack,
      isTimeout,
      timeoutMs,
      causes,
    },
    errors,
    timing: {
      testStart,
      failureCapture,
      duration,
    },
    _version: 3,
  };
  if (capture) analysis.capture = capture;

  fs.writeFileSync(artifacts.failureInfoPath, JSON.stringify(analysis, null, 2));

  return analysis;
}

// ─── Snippet / Cause / Timeout Helpers ────────────────────────────────────

function generateSnippet(
  stack: string,
  testInfo: TestInfo,
  consoleLogs?: ConsoleEntry[],
  allStacks?: string[]
): string | null {
  // Search for any user code file location (not just testInfo.file)
  let lineNumber: number | null = null;
  let targetFile: string = testInfo.file;

  // Try the test file first
  const escaped = testInfo.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = stack.match(new RegExp(`${escaped}:(\\d+):(\\d+)`));
  if (match) {
    lineNumber = parseInt(match[1], 10);
  }

  // Search across all stacks for any user code file
  if (lineNumber == null && allStacks) {
    for (const stk of allStacks) {
      const userFileMatch = stk.match(
        /(?:at\s+.+?\s+\()?([^\s(]+\.(?:ts|js|mjs)):(\d+):\d+\)?/
      );
      if (userFileMatch && !userFileMatch[1].includes('node_modules')) {
        targetFile = userFileMatch[1];
        lineNumber = parseInt(userFileMatch[2], 10);
        break;
      }
    }
  }

  // Fallback 1: testInfo.line
  if (lineNumber == null) {
    const line = (testInfo as unknown as { line?: number }).line;
    if (line) lineNumber = line;
  }

  // Fallback 2: last console step marker
  if (lineNumber == null && consoleLogs) {
    lineNumber = resolveLineFromConsoleSteps(consoleLogs, testInfo);
  }

  if (lineNumber == null) return null;

  return formatSnippet(targetFile, lineNumber);
}

function formatSnippet(filePath: string, lineNumber: number): string | null {
  let lines: string[];
  try {
    lines = fs.readFileSync(filePath, 'utf-8').split('\n');
  } catch {
    return null;
  }

  const start = Math.max(0, lineNumber - 5);
  const end = Math.min(lines.length, lineNumber + 3);
  const slice = lines.slice(start, end);

  const maxLineNum = end;
  const gutterWidth = String(maxLineNum).length;

  return slice
    .map((text, i) => {
      const num = start + i + 1;
      const marker = num === lineNumber ? '>' : ' ';
      const padded = String(num).padStart(gutterWidth);
      return `${marker} ${padded} | ${text}`;
    })
    .join('\n');
}

function resolveLineFromConsoleSteps(
  consoleLogs: ConsoleEntry[],
  testInfo: TestInfo
): number | null {
  // Find the last console entry matching step:<number>
  let lastStepNumber: number | null = null;
  for (let i = consoleLogs.length - 1; i >= 0; i--) {
    const stepMatch = consoleLogs[i].text.match(/^step:(\d+)$/);
    if (stepMatch) {
      lastStepNumber = parseInt(stepMatch[1], 10);
      break;
    }
  }
  if (lastStepNumber == null) return null;

  // Read the test file and find the line corresponding to this step
  let lines: string[];
  try {
    lines = fs.readFileSync(testInfo.file, 'utf-8').split('\n');
  } catch {
    return null;
  }

  // Step markers are emitted before each action; find the Nth action line
  let stepCount = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].match(/console\.log\(['"`]step:/)) {
      stepCount++;
      if (stepCount === lastStepNumber) {
        // Return the line after the step marker (the actual action)
        return i + 2; // +1 for 0-indexed to 1-indexed, +1 for next line
      }
    }
  }

  return null;
}

function extractCauseChain(error: unknown): ErrorCause[] {
  const causes: ErrorCause[] = [];
  const seen = new WeakSet<object>();
  let current = error;

  for (let depth = 0; depth < 10; depth++) {
    if (current == null || typeof current !== 'object') break;
    const cause = (current as { cause?: unknown }).cause;
    if (cause == null || typeof cause !== 'object') break;
    if (seen.has(cause as object)) break;
    seen.add(cause as object);

    const causeErr = cause as { message?: string; stack?: string };
    causes.push({
      message: causeErr.message ?? String(cause),
      stack: causeErr.stack ?? '',
    });
    current = cause;
  }

  return causes;
}

function extractTimeoutMs(msg: string): number | null {
  if (!/timeout/i.test(msg)) return null;
  const match = msg.match(/(\d+)\s*ms/);
  return match ? parseInt(match[1], 10) : null;
}

// ─── Private Helpers ───────────────────────────────────────────────────────

function stripAnsi(str: string): string {
  return str.replace(/\u001b\[[0-9;]*m/g, '');
}

const SELECTOR_PATTERNS: Array<{ method: string; regex: RegExp }> = [
  { method: 'locator', regex: /locator\((['"])(.+?)\1\)/ },
  { method: 'getByRole', regex: /getByRole\((['"])(.+?)\1\)/ },
  { method: 'getByText', regex: /getByText\((['"])(.+?)\1\)/ },
  { method: 'getByTestId', regex: /getByTestId\((['"])(.+?)\1\)/ },
  { method: 'getByLabel', regex: /getByLabel\((['"])(.+?)\1\)/ },
  { method: 'getByPlaceholder', regex: /getByPlaceholder\((['"])(.+?)\1\)/ },
  { method: 'getByAltText', regex: /getByAltText\((['"])(.+?)\1\)/ },
  { method: 'getByTitle', regex: /getByTitle\((['"])(.+?)\1\)/ },
  { method: 'frameLocator', regex: /frameLocator\((['"])(.+?)\1\)/ },
];

// Additional patterns for call logs and escaped selectors
const CALL_LOG_SELECTOR_PATTERN = /waiting for locator\((['"])(.+?)\1\)/;
const ESCAPED_LOCATOR_PATTERN = /locator\((['"])(.+?)(?:\\['"]|.)*?\1\)/;

function extractSelector(text: string): string {
  for (const { regex } of SELECTOR_PATTERNS) {
    const match = text.match(regex);
    if (match) return match[2].replace(/\\'/g, "'").replace(/\\"/g, '"');
  }
  // Call log pattern: "waiting for locator('...')"
  const callLogMatch = text.match(CALL_LOG_SELECTOR_PATTERN);
  if (callLogMatch) return callLogMatch[2].replace(/\\'/g, "'").replace(/\\"/g, '"');
  // Escaped locator pattern
  const escapedMatch = text.match(ESCAPED_LOCATOR_PATTERN);
  if (escapedMatch) return escapedMatch[2].replace(/\\'/g, "'").replace(/\\"/g, '"');
  return '';
}

function extractAction(text: string): string {
  // Check for explicit "locator.ACTION:" pattern (from Playwright error format)
  const locatorActionMatch = text.match(/locator\.(\w+):/);
  if (locatorActionMatch) return locatorActionMatch[1];

  if (text.includes('.selectOption')) return 'selectOption';
  if (text.includes('.pressSequentially')) return 'pressSequentially';
  if (text.includes('.dblclick')) return 'dblclick';
  if (text.includes('.click')) return 'click';
  if (text.includes('.fill')) return 'fill';
  if (text.includes('.type')) return 'type';
  if (text.includes('.hover')) return 'hover';
  if (text.includes('.check')) return 'check';
  if (text.includes('.uncheck')) return 'uncheck';
  if (text.includes('.select')) return 'select';
  if (text.includes('.press')) return 'press';
  if (text.includes('.scroll')) return 'scroll';
  if (text.includes('.drag')) return 'drag';
  if (text.includes('.waitFor')) return 'waitFor';
  if (text.includes('.goto')) return 'goto';
  if (text.includes('.navigate')) return 'navigate';
  if (text.includes('toBeVisible')) return 'toBeVisible';
  if (text.includes('toHaveText')) return 'toHaveText';
  if (text.includes('toContainText')) return 'toContainText';
  if (text.includes('toBeEnabled')) return 'toBeEnabled';
  if (text.includes('toBeDisabled')) return 'toBeDisabled';
  if (text.includes('toHaveClass')) return 'toHaveClass';
  if (/timeout/i.test(text)) return 'wait';
  return '';
}

function extractLocation(stack: string, testInfo: TestInfo, allStacks?: string[]): string {
  // 1. Try the test file in the primary stack
  const escaped = testInfo.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = stack.match(new RegExp(`${escaped}:(\\d+):(\\d+)`));
  if (match) {
    return `${path.basename(testInfo.file)}:${match[1]}`;
  }

  // 2. Search all stacks for any user code file (excluding node_modules)
  const stacksToSearch = allStacks ? [stack, ...allStacks] : [stack];
  for (const stk of stacksToSearch) {
    // Match file paths in stack traces: "at Something (/path/to/file.ts:42:10)"
    // or "at /path/to/file.ts:42:10"
    const fileMatches = stk.matchAll(
      /(?:at\s+(?:.+?\s+)?\(?)?([^\s(]+\.(?:ts|js|mjs)):(\d+):\d+\)?/g
    );
    for (const fm of fileMatches) {
      if (!fm[1].includes('node_modules')) {
        return `${path.basename(fm[1])}:${fm[2]}`;
      }
    }
  }

  // 3. Fall back to testInfo.line
  const line = (testInfo as unknown as { line?: number }).line;
  if (line) {
    return `${path.basename(testInfo.file)}:${line}`;
  }
  return '';
}

function extractSelectorDetails(text: string): FailureSelector | null {
  for (const { method, regex } of SELECTOR_PATTERNS) {
    const match = text.match(regex);
    if (match) {
      const value = match[2].replace(/\\'/g, "'").replace(/\\"/g, '"');
      return { raw: match[0], method, value };
    }
  }
  return null;
}

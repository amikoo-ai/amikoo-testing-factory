import type { Page, TestInfo } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { extractAndSaveElements, CaptureStoppedError } from './helpers/dom-extractor.js';
import type { ExtractionStats } from './helpers/dom-extractor.js';
import { analyzeFailure } from './helpers/failure-analyzer.js';
import type { CaptureStatus, ConsoleEntry, NetworkFailure } from './helpers/failure-analyzer.js';

// ─── Time budget ────────────────────────────────────────────────────────────
// The capture runs when the test function ends (or, as a fallback, in the page fixture's teardown),
// so whatever it waits on, the test run waits on.
// The budget is a ceiling for pathological pages, not a target: a normal capture takes well under
// a second, and a 24k-node page about 9 s. Past it, the capture is abandoned in favour of a plain
// screenshot and the run moves on.
const DEFAULT_BUDGET_MS = 30_000;
// Never squeeze below this, whatever the test timeout: a capture that needs 5 s should get them.
const MIN_BUDGET_MS = 10_000;
// Held back from the main capture for the fallback screenshot and failure_info.json.
const FALLBACK_RESERVE_MS = 5_000;
// Share of the main budget the in-page DOM walk may use before returning a partial tree.
const WALK_SHARE = 0.6;
// Removing the highlight overlay is a one-line evaluate; on a frozen page it would never return.
export const CLEANUP_TIMEOUT_MS = 1_000;

// resolveBudgetMs
// The total time captureFailure may take for one failed test.
// AMIKOO_CAPTURE_BUDGET_MS overrides the default; when the test has a timeout, the budget is also
// held to half of it, because a timed-out test's teardown gets one more test-timeout slot and the
// capture must finish well inside it. MIN_BUDGET_MS is the floor either way.
export function resolveBudgetMs(testTimeoutMs: number, env: Record<string, string | undefined> = process.env): number {
  const fromEnv = Number(env.AMIKOO_CAPTURE_BUDGET_MS);
  let budget = Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_BUDGET_MS;
  if (testTimeoutMs > 0) budget = Math.min(budget, Math.floor(testTimeoutMs / 2));
  return Math.max(budget, MIN_BUDGET_MS);
}

class BudgetExceeded extends Error {}

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BudgetExceeded()), Math.max(0, ms));
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

// Set on a TestInfo once its failure has been captured, so the page fixture's fallback call, which
// comes after the capture at the end of the test, does not capture again. Symbol.for so the
// ESM and CJS builds, which are separate module instances, see the same mark.
const CAPTURED = Symbol.for('amikoo-capture.captured');

export async function captureFailure(
  page: Page,
  testInfo: TestInfo,
  consoleLogs: ConsoleEntry[],
  networkFailures: NetworkFailure[]
): Promise<void> {
  if (testInfo.status === testInfo.expectedStatus) return;
  if ((testInfo as any)[CAPTURED]) return;
  (testInfo as any)[CAPTURED] = true;
  console.log('\n[amikoo-capture] Capturing DOM state...');
  // The console as it was when the test failed. The listener keeps recording while the capture
  // works in the page, and nothing from that point on is the app's doing.
  consoleLogs = consoleLogs.slice();

  const started = Date.now();
  const budgetMs = resolveBudgetMs(testInfo.timeout);
  const mainBudgetMs = Math.max(budgetMs - FALLBACK_RESERVE_MS, 1_000);
  const outputDir = resolveOutputDir(testInfo);

  // `stage` names what the capture was doing if the budget runs out; `stopped` tells an abandoned
  // capture to stop at its next step instead of writing files after we have moved on.
  let stage = 'buildDomTree';
  let stopped = false;
  let stats: ExtractionStats | undefined;

  const work = (async () => {
    const extraction = await extractAndSaveElements(page, outputDir, {
      walkDeadlineMs: Math.floor(mainBudgetMs * WALK_SHARE),
      shouldStop: () => stopped,
    });
    stats = extraction.stats;
    if (stopped) throw new CaptureStoppedError();

    stage = 'analyzeFailure';
    const failureInfoPath = path.join(extraction.outputDir, 'failure_info.json');
    const capture: CaptureStatus = {
      status: stats.truncated || stats.elementsOmitted > 0 ? 'truncated' : 'complete',
      durationMs: Date.now() - started,
      budgetMs,
      walkedNodes: stats.walkedNodes,
      elements: stats.elements,
      ...(stats.truncated ? { walkTruncated: true } : {}),
      ...(stats.elementsOmitted > 0 ? { elementsOmitted: stats.elementsOmitted } : {}),
    };
    await analyzeFailure(page, testInfo, consoleLogs, networkFailures, {
      jsonPath: extraction.jsonPath,
      screenshotPath: extraction.screenshotPath,
      failureInfoPath,
    }, capture);
    if (stopped) throw new CaptureStoppedError();

    stage = 'attach';
    await attachArtifacts(testInfo, failureInfoPath, extraction);
  })();
  // The deadline may win the race; the abandoned work must never surface as an unhandled rejection.
  work.catch(() => {});

  try {
    await withDeadline(work, mainBudgetMs);
    const s = stats!;
    console.log(
      `[amikoo-capture] DOM capture completed in ${secs(Date.now() - started)} ` +
      `(${s.walkedNodes} nodes walked in ${secs(s.walkMs)}, ${s.renderedBoxes} boxes drawn in ${secs(s.renderMs)}, ` +
      `${s.elements} elements saved${s.truncated ? ', walk TRUNCATED at its budget' : ''}` +
      `${s.elementsOmitted > 0 ? `, ${s.elementsOmitted} more left out past the element limit` : ''})`
    );
    return;
  } catch (error) {
    stopped = true;
    if (error instanceof BudgetExceeded) {
      console.warn(
        `[amikoo-capture] DOM capture stopped at its ${secs(mainBudgetMs)} budget during ${stage}; saving a plain screenshot instead`
      );
    } else {
      console.error(`[amikoo-capture] Error capturing DOM state during ${stage}:`, error);
    }
  }

  // Out of time while attaching: the full artifacts are written and mostly attached already.
  if (stage === 'attach') return;

  await captureFallback(page, testInfo, consoleLogs, networkFailures, outputDir, {
    status: 'partial',
    stage,
    durationMs: Date.now() - started,
    budgetMs,
  });
}

// captureFallback
// What a failure keeps when the full capture could not finish: failure_info.json (which needs no
// live page beyond a time-boxed title) and, time permitting, a plain viewport screenshot without
// highlight boxes or DOM JSON. failure_info.json goes first because it is the part that cannot
// fail on a frozen page. Bounded by FALLBACK_RESERVE_MS; never throws.
async function captureFallback(
  page: Page,
  testInfo: TestInfo,
  consoleLogs: ConsoleEntry[],
  networkFailures: NetworkFailure[],
  outputDir: string,
  capture: CaptureStatus
): Promise<void> {
  const fallbackStart = Date.now();
  const remaining = () => FALLBACK_RESERVE_MS - (Date.now() - fallbackStart);
  try {
    fs.mkdirSync(outputDir, { recursive: true });
    const failureInfoPath = path.join(outputDir, 'failure_info.json');
    const screenshotPath = path.join(outputDir, 'failure_screenshot_plain.png');

    let haveInfo = false;
    try {
      await withDeadline(
        analyzeFailure(page, testInfo, consoleLogs, networkFailures, {
          jsonPath: '',
          screenshotPath,
          failureInfoPath,
        }, capture),
        2_000
      );
      haveInfo = true;
    } catch {
      // only a hung page.title() can get here, and it is time-boxed below the deadline
    }

    // A frozen page never answers an evaluate, so even the cleanup gets a deadline.
    await withDeadline(
      page.evaluate(() => (window as unknown as { amikooCleanupHighlights?: () => void }).amikooCleanupHighlights?.()),
      Math.min(CLEANUP_TIMEOUT_MS, Math.max(remaining() - 1_000, 0))
    ).catch(() => {});

    let haveScreenshot = false;
    const screenshotMs = remaining();
    if (screenshotMs > 250) {
      try {
        await withDeadline(page.screenshot({ path: screenshotPath, fullPage: false, timeout: screenshotMs }), screenshotMs);
        haveScreenshot = true;
      } catch {
        // page closed, crashed or frozen: failure_info.json still goes out
      }
    }

    if (haveInfo) await attach(testInfo, 'capture-failure_info.json', failureInfoPath, 'application/json');
    if (haveScreenshot) await attach(testInfo, 'capture-failure_screenshot_plain.png', screenshotPath, 'image/png');
    const saved = [haveInfo && 'failure_info.json', haveScreenshot && 'plain screenshot'].filter(Boolean).join(' + ') || 'nothing';
    console.log(`[amikoo-capture] Saved fallback capture in ${secs(Date.now() - fallbackStart)}: ${saved}`);
  } catch (error) {
    console.error('[amikoo-capture] Fallback capture failed:', error);
  }
}

async function attach(testInfo: TestInfo, name: string, filePath: string, contentType: string): Promise<void> {
  try {
    await testInfo.attach(name, { path: filePath, contentType });
  } catch (error) {
    console.error(`[amikoo-capture] Failed to attach ${name}:`, error);
  }
}

async function attachArtifacts(
  testInfo: TestInfo,
  failureInfoPath: string,
  extraction: { jsonPath: string; screenshotPath: string; plainScreenshotPath: string }
): Promise<void> {
  await attach(testInfo, 'capture-failure_info.json', failureInfoPath, 'application/json');
  await attach(testInfo, 'capture-dom_elements.json', extraction.jsonPath, 'application/json');
  await attach(testInfo, 'capture-failure_screenshot.png', extraction.screenshotPath, 'image/png');
  if (fs.existsSync(extraction.plainScreenshotPath)) {
    await attach(testInfo, 'capture-failure_screenshot_plain.png', extraction.plainScreenshotPath, 'image/png');
  }
}

// resolveOutputDir
// One folder per failed attempt: <AMIKOO_CAPTURE_DIR or test-results/amikoo-capture>/<slug>-<testId>[-retryN].
// The test id keeps two tests with the same title (in different files or projects) apart.
export function resolveOutputDir(testInfo: TestInfo, env: Record<string, string | undefined> = process.env): string {
  const root = env.AMIKOO_CAPTURE_DIR || path.join('test-results', 'amikoo-capture');
  const slug = testInfo.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'test';
  const id = String(testInfo.testId || ''); // <fileId>-<testHash>: unique per test and project
  const retry = testInfo.retry ? `-retry${testInfo.retry}` : '';
  return path.join(root, `${slug}${id ? '-' + id : ''}${retry}`);
}

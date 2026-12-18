import type { Page, TestInfo, TestType } from '@playwright/test';
import { captureFailure } from './capture.js';
import { setupPageListeners } from './helpers/failure-analyzer.js';
import type { ConsoleEntry, NetworkFailure } from './helpers/failure-analyzer.js';

// Marks a test type that already carries the capture: wrapping it again returns it as is, so a
// test is never captured twice.
const WRAPPED = Symbol.for('amikoo-capture.withCapture');

// One wrapped test per base test, per process: the ESM and the CJS wrapper of the hook both ask for
// it, and they must hand out the very same test type.
const CACHE_KEY = Symbol.for('amikoo-capture.cache');
const cache: WeakMap<object, unknown> =
  ((globalThis as any)[CACHE_KEY] ??= new WeakMap<object, unknown>());

// What the `page` fixture recorded for one test, kept on its TestInfo. Symbol.for so the ESM and
// CJS builds, which are separate module instances, share it.
const STATE = Symbol.for('amikoo-capture.state');
interface PageState {
  page?: Page;
  consoleLogs: ConsoleEntry[];
  networkFailures: NetworkFailure[];
}
const stateOf = (testInfo: TestInfo): PageState =>
  ((testInfo as any)[STATE] ??= { consoleLogs: [], networkFailures: [] });

// withCapture
// Returns `base` extended with the failure capture. Every test type built on the result (any number
// of `.extend()` calls, `mergeTests` included) inherits it.
//
// When: as soon as the test function ends, before afterEach hooks and fixture teardown run, so a
// cleanup that logs out, navigates away or closes the page cannot change what is captured. That
// moment has no public hook: Playwright's own screenshot-on-failure uses a private TestInfo callback,
// and so does this (onTestFunctionEnd). Where the callback is not found, the capture runs in the
// `page` fixture's teardown instead, as before.
//
// Which page: the one the `page` fixture handed to the test. A project that redefines `page`
// without asking for ours (building it from `browser`, or a worker-scoped page) skips our `page`
// fixture; the capture then takes the newest open page in this worker.
export function withCapture<T extends TestType<any, any>>(base: T): T {
  if (!base || (base as any)[WRAPPED]) return base;
  const hit = cache.get(base as object);
  if (hit) return hit as T;
  const wrapped = (base as TestType<any, any>).extend<{ _amikooCapture: void }>({
    _amikooCapture: [
      async ({ playwright }: any, use: () => Promise<void>, testInfo: TestInfo) => {
        onTestFunctionEnd(testInfo, () => captureCurrentPage(playwright, testInfo));
        await use();
      },
      { auto: true },
    ],
    page: async ({ page }: any, use: (page: any) => Promise<void>, testInfo: TestInfo) => {
      const state = stateOf(testInfo);
      const listeners = setupPageListeners(page);
      Object.assign(state, { page }, listeners);
      await use(page);
      // The fallback: does nothing when the failure was already captured at the end of the test.
      await captureFailure(page, testInfo, listeners.consoleLogs, listeners.networkFailures);
    },
  } as any);
  Object.defineProperty(wrapped, WRAPPED, { value: true });
  cache.set(base as object, wrapped);
  return wrapped as T;
}

async function captureCurrentPage(playwright: unknown, testInfo: TestInfo): Promise<void> {
  if (testInfo.status === testInfo.expectedStatus) return;
  try {
    const state = stateOf(testInfo);
    const own = state.page && !state.page.isClosed() ? state.page : undefined;
    const page = own ?? newestOpenPage(playwright);
    if (!page) return;
    await captureFailure(page, testInfo, own ? state.consoleLogs : [], own ? state.networkFailures : []);
  } catch (error) {
    console.error('[amikoo-capture] Capture at the end of the test failed:', error);
  }
}

// The newest open page of any browser context in this worker (private: Playwright's own
// _allContexts(), or each browser type's context set on versions without it).
function newestOpenPage(playwright: any): Page | undefined {
  try {
    const contexts: any[] = typeof playwright?._allContexts === 'function'
      ? [...playwright._allContexts()]
      : [playwright?.chromium, playwright?.firefox, playwright?.webkit].flatMap((t) => (t?._contexts ? [...t._contexts] : []));
    const pages: Page[] = contexts.flatMap((c) => (typeof c?.pages === 'function' ? c.pages() : []));
    return pages.filter((p) => !p.isClosed()).at(-1);
  } catch {
    return undefined;
  }
}

// onTestFunctionEnd
// Runs `callback` once the test function has ended, before afterEach hooks, through the private
// callback Playwright calls there for its own screenshot-on-failure. Its shape changed over time:
//   1.59+         _onDidFinishTestFunctionCallbacks: a Set of callbacks
//   1.57 – 1.58   _onDidFinishTestFunctionCallback:  one callback
//   1.41 – 1.56   _onDidFinishTestFunction:          one callback (missing in 1.45.0 only)
// Returns false when none is found; the `page` fixture's teardown then captures instead.
function onTestFunctionEnd(testInfo: TestInfo, callback: () => Promise<void>): boolean {
  const info = testInfo as any;
  const set = info._onDidFinishTestFunctionCallbacks;
  if (set && typeof set.add === 'function') {
    set.add(callback);
    return true;
  }
  for (const key of ['_onDidFinishTestFunctionCallback', '_onDidFinishTestFunction']) {
    if (!(key in info)) continue;
    const previous = info[key];
    info[key] = async () => {
      try {
        if (typeof previous === 'function') await previous.call(info);
      } finally {
        await callback();
      }
    };
    return true;
  }
  return false;
}

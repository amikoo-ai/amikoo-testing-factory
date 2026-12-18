# Audit rules

Every rule `scripts/audit.mjs` checks, with its id as it appears in the findings.

Severity:

- **high**: the test can pass while the behavior it covers is broken, or the suite's result is wrong (tests silently not run, a run that hangs, a leaked credential).
- **medium**: makes results flaky or slow, or makes tests break when the UI changes without any behavior change.
- **low**: goes against Amikoo's test rules and costs maintenance, but rarely changes a result on its own.

`Playwright` in the last column means the rule only runs on Playwright code (a file that imports `@playwright/test`, directly or through a fixture file). The others also run on Vitest, Jest and Mocha tests.

## Weak assertions

| Id | Severity | Detects | Why it matters | Fix | Scope |
|---|---|---|---|---|---|
| `no-assertions` | high | A test with no `expect`/`assert` and no call to a helper that asserts | It passes as long as nothing throws: it proves the page didn't crash, not that the feature works | Assert the outcome the test is named for | all |
| `always-passes` | high | `expect(locator).toBeTruthy()` / `toBeDefined()` (a locator object is always truthy); `expect(true).toBe(true)` and other constants; `toHaveText('')`, `toContainText('')`, `toHaveText(/.*/)` | The assertion can never fail | `await expect(locator).toBeVisible()` or a value matcher with the expected value | all |
| `missing-await` | high | A web-first matcher (`toBeVisible`, `toHaveText`, …), `expect.poll`, or `.resolves`/`.rejects` without `await` | The promise is never awaited, so the check never happens, or happens after the test ended | `await expect(…)…` | all; web-first matchers Playwright |
| `non-retrying-assertion` | medium | `expect(await locator.textContent()).toBe(…)`, `expect(await x.isVisible()).toBe(true)`, `expect(await locator.count())…`, `expect(page.url())…` | Reads the page once, at whatever moment the line runs: flaky on slow pages | The web-first matcher the message names: `toHaveText`, `toBeVisible`, `toHaveCount`, `toHaveURL`, … | Playwright |
| `boolean-assertion` | medium | `expect(a === b).toBe(true)`, `expect(list.includes(x)).toBeTruthy()` | On failure it says "expected true, received false", with no values to debug | `expect(a).toBe(b)`, `expect(list).toContain(x)` | all |
| `presence-only` | medium | Every assertion in the test only checks that something exists or is visible, on elements not found by their text or name (`toBeVisible` on `getByRole('dialog')`, `toBeTruthy`) | It proves something appeared, not that it shows the right content or that the action worked | Assert the content or state the test is about: text, value, count, URL | all |
| `negative-only` | medium | Every assertion is negative (`not.…`, `toBeHidden`) | A blank page, an error page or the wrong page passes too | Add a positive check that the page is in the expected state | all |
| `status-only` | medium | Every assertion is on a response status (`res.ok()`, `status()`) | A 200 with the wrong body, or a request that changes nothing, still passes | Assert the response body, or the change it should cause | all |
| `assertion-in-loop` | medium | `for (const row of await rows.all()) { expect(…) }`, `texts.forEach(t => expect(…))` over page items, with no count check in the test | An empty list runs zero assertions and the test passes | Assert the count first (`toHaveCount(n)`), or assert the whole list at once (`toHaveText([...])`) | all |
| `config-loose-screenshot` | medium | `maxDiffPixelRatio` > 0.05, `maxDiffPixels` > 500 or `threshold` > 0.3 in the Playwright config | Visible changes pass the screenshot comparison | Lower the tolerance; mask dynamic regions instead (`mask: [...]`) | config |
| `vague-matcher` | low | `toBeTruthy`, `toBeFalsy`, `toBeDefined` on a value | Accepts almost any value, so a wrong one passes | Assert the expected value | all |
| `loose-count` | low | `toBeGreaterThan(0)`, `toBeGreaterThanOrEqual(1)`, `not.toHaveCount(0)` | Any number of items passes, including the wrong one | `toHaveCount(n)` with the number the data setup implies | all |

## Masked failures

The test, or the run, reports a pass although something failed or was never checked. Rules marked *config* read the Playwright config; rules marked *run* need a Playwright JSON report passed with `--report`.

| Id | Severity | Detects | Why it matters | Fix | Scope |
|---|---|---|---|---|---|
| `assertion-in-try-catch` | high | An assertion inside `try { }` whose `catch` doesn't rethrow | The failure is caught and the test passes | Remove the try/catch; if a step is really optional, make that explicit and assert the state either way | all |
| `swallowed-error` | high | `.catch(() => {})` (or `=> false`, `=> null`, `=> undefined`, …) on an assertion or action, anywhere in the call chain (`.click({ timeout: 1000 }).catch(…)`) | A failing click or assertion is ignored | Remove the `.catch` | all |
| `tolerated-error` | medium | The same `.catch` on a wait or query (`waitFor`, `isVisible`) | A spinner that never goes away or a missing element goes unnoticed; the next step fails somewhere less obvious, or not at all | Wait for the state the test needs with a web-first assertion; if the element is optional, say so in a named helper | all |
| `conditional-assertion` | medium | An assertion inside `if (await x.isVisible())` (or `count()`, `textContent()`, …) | When the condition is false the assertion silently doesn't run | Make the page state deterministic in setup, then assert unconditionally | all |
| `early-return` | medium | `if (…) return;` in a test, before its last assertion | When the condition holds, the test passes having checked nothing | Set up the state so the condition can't happen; if it's a real precondition, `test.skip(condition, 'reason')` makes it visible | all |
| `skip-on-page-state` | medium | `test.skip(…)` or `test.fixme(…)` whose condition reads the page or data (`await`, `count()`, `isVisible()`, a response). Environment checks (`browserName`, `process.env`) aren't flagged, and neither is a declared skip, `test.skip('title', fn)` (that's `skipped-test`) | When the app breaks (no rows, no button), the test skips instead of failing | Create the data the test needs; skip only on environment conditions | all |
| `expected-failure` | medium | `test.fail()` | The suite stays green while this behavior is broken, and nobody looks at it again | Fix the bug, or track it in the bug tracker and keep the test failing visibly | Playwright |
| `config-update-snapshots` | high | `updateSnapshots: 'all'` or `'changed'` in the Playwright config | Every screenshot and snapshot assertion rewrites its baseline instead of failing | Update baselines on purpose with `--update-snapshots`, never in the config | config |
| `config-ignore-snapshots` | high | `ignoreSnapshots` set to anything but `false` | Screenshot and snapshot assertions aren't checked | Remove it, or limit it to the environments where screenshots can't match, and say so | config |
| `config-retries` | medium | `retries` above 0 in the Playwright config (for example `process.env.CI ? 2 : 0`) | A test that fails and then passes on a retry is reported as flaky, and the run still passes: an intermittent app bug looks like a green run | Keep retries only as an explicit team decision, and track every flaky test (`passed-on-retry`) until it's fixed | config |
| `config-forbid-only` | low | No `forbidOnly`, or `forbidOnly: false` | A `test.only` left in the code silently narrows the CI run | `forbidOnly: !!process.env.CI` | config |
| `config-test-ignore` | low | `testIgnore` or `grepInvert` in the config | Matching tests never run | Check the exclusion is deliberate and documented | config |
| `retries-in-code` | low | `describe.configure({ retries })`, `this.retries()`, `jest.retryTimes()` | Retries hide flaky tests | Fix the flakiness; keep retries in the config only, as a team decision | all |
| `passed-on-retry` | medium | A test that failed and then passed on a retry in the report | The run counts it as passed; the failure may be an intermittent app bug | Find the cause with the trace of the failed attempt; triage it as flaky | run |
| `expected-failure-ran` | medium | A `test.fail` test that failed as expected in the report | Counted green while the behavior is broken | As for `expected-failure` | run |
| `skipped-at-runtime` | low | A test skipped during the run that isn't skipped unconditionally in the code, with the skip reason from the report | What didn't run, and why | Check each reason still holds | run |

Not flagged on purpose: `expect.soft`. A failed soft assertion still fails the test at the end; it only lets the test continue to collect more failures.

## Anti-patterns

| Id | Severity | Detects | Why it matters | Fix | Scope |
|---|---|---|---|---|---|
| `focused-test` | high | `test.only`, `describe.only`, `fit`, `fdescribe` | Only these tests run; everything else is silently skipped (unless CI sets `forbidOnly`) | Remove `.only`; set `forbidOnly: !!process.env.CI` in the config | all |
| `debug-leftover` | high | `page.pause()`, `debugger;` | The run stops or hangs | Remove it | all |
| `hardcoded-secret` | high | A string assigned to `password`, `token`, `secret`, `apiKey`…, or typed into a password field (except in a test whose title says the credential is wrong, invalid, incorrect, unknown or expired) | The credential is in the repo and its history | Read it from an environment variable; rotate the credential | all |
| `fixed-wait` | medium | `waitForTimeout(n)`, `setTimeout` promises, `sleep(n)`, `delay(n)` | Too long wastes time on every run; too short fails on slow runs. The summary adds up the literal durations | Wait for the condition: a web-first assertion, `waitForResponse`, `toHaveURL` | all |
| `skipped-test` | medium | `test.skip('title', …)`, `test.fixme`, `xit`, `describe.skip`, `test.skip()` with no condition | Reported as skipped, proves nothing, and is easy to forget. Conditional skips (`test.skip(browserName === 'webkit', 'reason')`) aren't flagged | Fix and re-enable it, or delete it and track the gap | all |
| `force-action` | medium | `{ force: true }` | Skips the checks that the element is visible, enabled and not covered, so the test can click what a user can't | Find why the normal action fails (an overlay, an animation, a disabled state) and wait for or fix that | Playwright |
| `legacy-api` | medium | `page.click('sel')`, `page.fill('sel', …)`, `page.$`, `page.$$`, `page.waitForSelector`, `elementHandle()` | No locator auto-waiting or strictness; discouraged by Playwright | Use locators: `page.getByRole(…).click()` | Playwright |
| `shared-page` | medium | `newPage()` or `newContext()` inside `beforeAll` | Tests share one page and its state: order-dependent and hard to run alone | Use the `page` fixture per test; share login with `storageState` | Playwright |
| `xpath-selector` | medium | `locator('//…')`, `xpath=` | Tied to DOM structure; breaks on layout changes | Role, label, text or test id locator | Playwright |
| `brittle-css` | medium | `nth-child`, `:first-child`, CSS chains of 4+ levels, generated class names (`css-1x2y3z`, `Button__primary___3xYz1`) | Breaks when the layout or the build changes, without any behavior change | Role, label, text or test id locator | Playwright |
| `css-selector` | low | Other CSS selectors (`.btn-primary`, `#submit`) | Tied to implementation details; the test rules prefer user-facing locators | Role, label, text or test id locator | Playwright |
| `positional-locator` | low | `.first()`, `.last()`, `.nth(i)` | Hides strict-mode errors and picks a different element when the order changes | Narrow the locator: scope to a container, `filter({ hasText })` | Playwright |
| `serial-mode` | low | `test.describe.serial`, `mode: 'serial'` | Tests depend on each other's state; one failure cascades | Make each test create its own data | Playwright |
| `networkidle` | low | `waitForLoadState('networkidle')`, `waitUntil: 'networkidle'` | Discouraged by Playwright: slow, and never settles on apps that poll | Wait for what the user sees | Playwright |
| `hardcoded-url` | low | `goto('https://…')` | Ties the test to one environment | `use.baseURL` and relative paths | Playwright |

## Is each test genuinely verified?

The summary's `verification` sorts every test (skipped ones apart) into three groups:

- **not verified**: it can't fail on the behavior it covers. It has no assertion, is a `test.fail`, or every one of its assertions is `always-passes` or `missing-await`.
- **weakly verified**: it checks something, but can pass with the behavior broken in common cases: `presence-only`, `negative-only`, `status-only`, `assertion-in-loop`, `conditional-assertion`, `early-return`, `skip-on-page-state`, an assertion in `try/catch` or behind a swallowed error, or some (not all) assertions that can't fail.
- **verified**: none of the above. This says the test's assertions can fail; it doesn't say they cover the right behavior (that's the `amikoo-coverage` skill's job).

Tests that assert through a helper are judged on the test's assertions plus the helper's (and the helpers it calls, two levels down): a test whose only checks are a helper's status assertions and its own `res.status()` is status-only.

## Silencing a finding

When the team has decided a finding is acceptable, they can say so in the code, on the same line or the line above:

```ts
// amikoo-audit-ignore fixed-wait: waits for the 300 ms CSS transition (#123)
await page.waitForTimeout(300);
```

Without a rule id, every rule on that line is silenced. Silenced findings are counted separately and reported as accepted, so they stay visible. The audit never adds these comments itself.

## Known limits

- Static and heuristic: it reads code as text, and doesn't run or type-check it.
- Assertions inside helpers count only when the helper's own body contains `expect` or `assert` and it is defined in a scanned file. Helpers are matched by name, so two helpers with the same name in different files are merged. Custom matchers (`expect.extend`) count as assertions.
- Fixed-wait time adds up literal durations once per occurrence; loops and variables aren't counted.
- Cypress specs are skipped: `*.cy.*` files, a `cypress/` folder, and files that call `cy.*` in code without importing `@playwright/test`. A `cy.*` in a comment or string doesn't count.
- `--report` reads one Playwright JSON report. Its results describe the code and environment of that run: check its start time and that it ran the same tests. A run without retries can't show `passed-on-retry`.

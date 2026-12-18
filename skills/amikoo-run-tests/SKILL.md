---
name: amikoo-run-tests
description: Run a project's Playwright tests and get a compact JSON summary — totals, each failing or flaky test with its error, location, screenshot, trace and error-context paths, and a failure capture (the page's elements and a numbered screenshot at the moment it failed). Each run keeps its own evidence folder so reruns never overwrite it. Use when asked to run the e2e or Playwright tests, rerun one failing test, repeat a test to check for flakiness, or summarize an existing Playwright JSON report.
---

When substituting script or file paths in shell commands, use forward slashes on Windows and quote each path argument.

# Amikoo run tests

Run Playwright and return a short summary. The full report, log, traces, screenshots and failure captures stay on disk under `.amikoo/runs/<timestamp>/`. The runner itself sends nothing anywhere; the project's own reporters still run (see below).

## Before you start

- Run the `amikoo-setup` skill if `.amikoo/` does not exist. Its `project.playwrightConfigs` lists the config files; pass the right one with `--config` when it is not at the project root.
- If the config has no `webServer`, the app must already be running at its `baseURL`. Ask the user to start it, or start it with the dev script from `project.scripts`.

## The runner

Run from the project root:

```bash
# Whole suite
node "<this skill's directory>/scripts/run.mjs" --config tests/e2e/playwright.config.ts

# One test, then 3 more times to check for flakiness
node "<this skill's directory>/scripts/run.mjs" --grep "<test title>"
node "<this skill's directory>/scripts/run.mjs" --grep "<test title>" --repeat-each 3

# Summarize a report that already exists
node "<this skill's directory>/scripts/run.mjs" --report path/to/report.json
```

Other options: `--project <name>`, `--headed`, `--out <dir>`, `--no-capture`, and anything after `--` goes to `playwright test` unchanged.

The runner sets the output folder and traces (`retain-on-failure`) for each run, so earlier runs are never overwritten. Playwright's traces record every value a test types, passwords included, and are attached to the results. It **keeps the project's own reporters** and adds a JSON reporter next to them, by running through a temporary config that imports the project's config and is deleted afterwards. Never pass `--reporter` yourself: in Playwright it replaces the config's reporters, which silences reporters the team relies on, so the runner refuses it after `--`. Use `--replace-reporters` only when the user asks for it. The summary's `reporters` field says which happened.

**The project's reporters run as configured.** A reporter that uploads results (to a dashboard, say) uploads these runs too. If the user doesn't want a run sent there, use `--replace-reporters`.

### Failure capture

Every run records each failed test's page at the moment it failed, with nothing installed in the project and none of its files changed: the runner preloads `scripts/capture/` into Playwright's processes (see `scripts/capture/SOURCE.md`). Per failed attempt it writes `.amikoo/runs/<timestamp>/capture/<test>-<test id>/`:

- `failure_info.json` — the failed action, its full locator, the error, the line that failed (in a page object or helper when that is where the locator lives), the page URL and title, console errors and failed network requests.
- `dom_elements.json` — the page's elements at the failure: tag, text, identifying attributes, CSS path and position. Each has a `highlight_index`.
- `failure_screenshot.png` — the page with those elements boxed and numbered by `highlight_index`.
- `failure_screenshot_plain.png` — the same page without the boxes.

The page is recorded as soon as the test fails, before `afterEach` hooks and fixture cleanup run, so a cleanup that logs out or navigates away does not change it. Field values are what the fields held at that moment, as the test typed them, except password fields, which keep only their length (`[masked: 8 characters]`). The capture is also attached to the test results, so the project's report and its reporters get it. `--no-capture` turns it off. Playwright older than 1.41 in an ESM project runs without it.

## Reading the summary

- `totals` — passed, failed, flaky, skipped test runs.
- `failures` — tests that failed on every run: `title`, `file`, `runs` counts, the first lines of `error`, `errorLocation`, `attachments` (screenshot, trace, error-context), and `capture`: its `status` (`complete`; `truncated` when the element list is incomplete, on a huge page, with a `note`; `partial` when the page froze and only `failure_info.json` and the plain screenshot were saved; `missing` when the test failed without an open browser page, or the capture did not load), the file paths, the element counts, the page `url`, the failed `selector`, and `problems` if a file is missing or unreadable. Read it with the `amikoo-triage` skill's capture script.
- `capture` (top level) — how many failures were captured, and the problems if any were not. `capture.off` when the run had no capture (`--no-capture`).
- `flaky` — tests with mixed results across retries or `--repeat-each`.
- `uncheckedTestEdits` — present when test code (specs, page objects, fixtures, helpers under the test folders) changed since the last commit without an `amikoo-triage` assertion-check snapshot of its committed version. If those edits repair failing tests, the repair skipped triage: run the `amikoo-triage` skill before calling it done. New tests need no snapshot.
- `errors` — config or global setup errors. No report at all means the run never started; read `logTail` and `log`.

For a failure, read its capture with the `amikoo-triage` skill's capture script and `error-context.md` (Playwright's accessibility snapshot at the failure), then look at the numbered screenshot. Open the trace with `npx playwright show-trace <trace.zip>` only if the user wants to watch it.

## Other test runners

For unit and API tests (Vitest, Jest, Mocha), use the project's own scripts from `project.scripts` and report their result separately. Do not combine their counts with Playwright's.

## Report

One line per suite: `<suite>: <passed> passed, <failed> failed, <flaky> flaky` and the run folder. Then each failure's title and first error line. If the summary's `capture` lists problems, say which failures have no usable capture. Never claim a pass you didn't see in a summary.

On Git Bash, MSYS may rewrite arguments beginning with `/` (including grep patterns). For commands with such literal arguments, use `MSYS_NO_PATHCONV=1` and supply explicit filesystem paths for file arguments.

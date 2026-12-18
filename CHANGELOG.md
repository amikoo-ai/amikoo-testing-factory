# Changelog

## 0.1.0 — 2026-12-17

First release.

- Plugin for Claude Code, Cursor and Codex: skills in the Agent Skills format, subagents that run them in their own context, and a validation script and CI workflow for the layout
- Runs on macOS, Linux and Windows (Git Bash or PowerShell): scripts print paths with forward slashes, skills quote script paths, and CI runs the runner, the failure capture and the scripts on Windows
- `amikoo-setup`: checks Node, Playwright and browsers; reports the package manager, test scripts, runners, Playwright configs and spec locations; creates the `.amikoo/` output folder
- `amikoo-explore` (`amikoo-explorer` agent): explores a running app in a real browser with accessibility snapshots
- Testing pipeline, run end to end by `amikoo-qa`, stopping where a person needs to decide:
  - `amikoo-repo-map`, `amikoo-fe-map` (frontend repos only) and `amikoo-coverage`: repo, frontend and coverage maps
  - `amikoo-test-plan` and `amikoo-write-tests`: test plans from acceptance criteria, and Playwright tests written to them (Page Object Model by default, strict single-element locators, no fixed waits, `baseURL`-relative navigation)
  - `amikoo-run-tests`: runs Playwright with one evidence folder per run and summarizes failures and flaky tests as JSON; keeps the project's own reporters (`--replace-reporters` opts out); flags test edits made without an assertion-check snapshot
  - `amikoo-triage`: reproduces failures, repairs test bugs (broken locator, changed UI flow, data dependency), and classifies the rest as app-bug, flaky, env, spec-change or needs-decision
  - `amikoo-failure-report`: the failure report and one bug file per app bug
  - Agents: `amikoo-repo-mapper`, `amikoo-fe-mapper`, `amikoo-coverage-auditor`, `amikoo-test-designer`, `amikoo-test-fixer`, `amikoo-failure-reporter`
- Failure capture, local only: when a test fails, `amikoo-run-tests` records the page before `afterEach` and fixture cleanup, with nothing installed in the project: `failure_info.json` (action, locator, error, failing line, console errors, failed requests), `dom_elements.json`, and a numbered and a plain screenshot. `--no-capture` turns it off. Its source, build and compatibility tests are in `capture/`
- Assertion check (`amikoo-triage/scripts/assertion-guard.mjs`): compares every assertion and locator before and after a repair, test by test. Removed, weakened or negated assertions, and added skips, retries, fixed waits or swallowed errors are violations; changed expected values or matchers, raised timeouts, `force: true` and broadened locators need a cited spec change or the user's approval
- `amikoo-migrate-tests` (`amikoo-test-migrator` agent): migrates Cypress or Selenium (`selenium-webdriver`, JS/TS) suites to Playwright Test in TypeScript, batch by batch, with a static inventory of the old suite, a test-by-test parity check, and locators taken from the current app. The old suite is never changed
- `amikoo-test-audit` (`amikoo-test-auditor` agent): static, read-only audit of a Playwright, Vitest, Jest or Mocha suite for weak assertions, masked failures and anti-patterns, with Playwright config checks and an optional run report; sorts every test as verified, weakly verified or not verified and writes a prioritized report
- `amikoo-change-impact` (`amikoo-impact-analyzer` agent): works out what to test after a change (branch, commits, uncommitted work or pull request). Follows imports, routes, fixtures and server handlers to the tests that cover the change, runs them, flags tests likely to break, and lists changed behavior with no test

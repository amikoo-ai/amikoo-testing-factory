---
name: amikoo-write-tests
description: Write Playwright end-to-end tests (and API or unit tests in the project's own runner) from an Amikoo test plan, name each one for the behavior it checks, run them, and report which criteria pass, fail, or are uncovered. Use when asked to write, add, or generate tests for a feature, spec, plan, or user flow, or to cover acceptance criteria or coverage gaps with tests.
---

# Amikoo write tests

Turn `qa/plans/<feature>.md` into tests that run green against a correct app, then report results per acceptance criterion.

## Before you start

- Run the `amikoo-setup` skill if `.amikoo/` does not exist. Use its `project` output for the Playwright config, test folder, runners and scripts.
- A plan is required. If `qa/plans/<feature>.md` is missing, run the `amikoo-test-plan` skill first. If the spec or criteria changed since the plan was written, update the plan first.
- The feature must be built. If the user hasn't said it is, ask.
- If the project has no Playwright config, ask before creating one. Propose `playwright.config.ts` with `testDir`, `baseURL`, a `webServer` from the dev script, `trace: 'retain-on-failure'` and `screenshot: 'only-on-failure'`.

## 1. Check what already exists

- Search the test folders for tests that already assert each criterion's outcome (`qa/TEST_COVERAGE_MAP.md` helps if present). Don't add a test that duplicates one already asserting the same outcome; list it as covered.
- Read two or three existing tests at each level, plus the page objects, fixtures and helpers they import, and follow their patterns: structure, data setup, naming, file layout. With no clear pattern, use the Page Object Model.
- Get each e2e selector from the plan. If the plan lacks one, take it from an `amikoo-explore` snapshot of the current app; never invent a role, name or test id.

## 2. Write the tests

Rules for every level: `references/test-rules.md`. In short:

- Name each test after the behavior it checks, using the plan's test case: `test('<test case from the plan>', …)`. Don't prefix names with AC IDs; the plan's table links each test to its criterion. Group a feature's tests in one `describe('<feature>')`.
- **e2e** go in the Playwright `testDir`, in `<feature>.spec.ts` unless the project already groups tests differently.
- **api / unit** go where the project keeps them, in its runner (Vitest, Jest…). If the project has no runner for that level, or the user says another team owns those tests, don't write them; list them as uncovered.
- Only create or edit test files and their fixtures and helpers. Never edit application code, specs or contracts to make a test pass.

## 3. Run them

- e2e: the `amikoo-run-tests` skill, with `--grep "<feature>"` first, then the full suite to catch order dependence.
- api / unit: the project's script from `project.scripts`.

A test that fails because the test is wrong (selector, wait, data) is yours to fix now. A test that fails because the app contradicts the criterion stays as written: that is a finding, and it goes to the `amikoo-triage` skill. Never weaken an assertion to get green.

Report only what ran. If a command was blocked, not approved, or never started, say so; don't describe a file change or a run as done until it actually happened.

## Report

- A table: AC | test file and name | level | result (passed, failed, uncovered or blocked).
- Each suite's totals as `<passed> passed, <failed> failed`, and the run folder. Report a suite that could not run as such; never infer a pass.
- For each failure: the AC, test name and first error line, and whether triage is needed.
- The list of new or changed test files, so the `amikoo-coverage` skill can verify them.
- Any flakiness risks you saw in existing tests (fixed waits, brittle selectors, shared state), offered as an optional follow-up, not applied. For a full review of the suite, suggest the `amikoo-test-audit` skill.

---
name: amikoo-coverage
description: Audit which behaviors and acceptance criteria are actually verified by tests — link each test to the modules it exercises by reading its assertions, record its level (unit, integration, e2e), and list gaps by priority in TEST_COVERAGE_MAP.md. Use when asked what is tested or untested, for test coverage or coverage gaps of a module or feature, before planning test work, or to verify newly written tests.
---

# Amikoo coverage

Write or refresh `qa/TEST_COVERAGE_MAP.md` (or `TEST_COVERAGE_MAP.md` at the root, if that one already exists). Write no other files.

## Before you start

- Scope: the module, feature or whole app the user names. Record it at the top of the map. For a scoped audit, update that section only and keep the findings for other modules.
- Read `qa/REPO_MAP.md` (or `REPO_MAP.md`) if present and check the module paths against current source. If it is missing or stale, rebuild the boundaries you need from entry points, route registrations, packages and imports, or run the `amikoo-repo-map` skill first.
- Read the specs, plans (`qa/plans/`) and API contracts for expected behavior.

## Steps

1. **Find tests** across the repo, including colocated tests. Read their assertions and trace helpers, fixtures, mocks, page objects and API calls to see which modules and behaviors they verify. A test may verify several modules. A file name, import, route visit or mocked dependency alone is not evidence.
2. **Identify the level** from the boundaries actually exercised: unit, integration (API), or end-to-end. For a mocked boundary, record what the test verifies and which real integration stays untested. Flag skipped tests separately.
3. **Check behavior**: happy paths, validation, failure handling, permissions, state changes, and UI states (empty, loading, error).
4. **For new tests** (from the `amikoo-write-tests` skill or the user), check their asserted outcomes against the criteria they claim, find existing tests with equivalent assertions, and list the gaps that remain.

Map format and statuses: `references/coverage-format.md`.

This map says which behaviors are tested. To find tests that can't fail or are likely to flake (weak assertions, masked failures, fixed waits, brittle selectors), use the `amikoo-test-audit` skill.

## Rules

- Never copy a credential value (password, token, API key) into the map, including in a quoted assertion, even when a test or config hard-codes it: give the file and line, or the environment variable the code reads.
- Use `missing` only after searching the relevant test locations and finding no assertion for that behavior. Use `unverified` when the evidence is insufficient. In prose, say a flow *appears* untested unless you've confirmed it.
- Report implemented coverage (what the test source asserts) and observed execution history (what runs show passing or failing) separately. Use an existing coverage report only when its scope and revision are known, and label line and branch metrics as such.
- Never infer a pass from the number of tests, a coverage percentage from anything but a coverage tool, or test quality from test names and metadata alone — read the assertions.

## Report

The map path and the highest-priority gaps, each with the outcome a test should assert and the suggested level.

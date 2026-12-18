---
name: amikoo-test-plan
description: Turn acceptance criteria into a test plan — one row per test case with its level (unit, API, e2e), the data it needs, and the role and accessible name each UI step selects by. Reads a spec when one exists; otherwise derives criteria from a user story or an amikoo-explore run and has the user confirm them. Use when asked to plan tests, design test cases, list what to test for a feature, or before writing tests for a spec or story.
---

# Amikoo test plan

Produce `qa/plans/<feature>.md`: a table that covers every acceptance criterion at the lowest test level that proves it. Write no tests and run nothing.

## Before you start

- Run the `amikoo-setup` skill if `.amikoo/` does not exist. Note which runners the project has (`project.runners`); only plan levels the project can run, or flag the gap.
- Read `qa/REPO_MAP.md` (or `REPO_MAP.md`) if present to find the modules involved. Read `qa/TEST_COVERAGE_MAP.md` if present so you don't plan cases that already have equivalent assertions.
- Use a kebab-case `<feature>` name and keep it for the whole pipeline: plan, tests, triage and report all use it.

## 1. Get the acceptance criteria

In this order:

1. **A spec in the repo** (the user names it, or look in `specs/`, `docs/`, the issue the user links). Use its AC IDs as written. Read any API contract (OpenAPI, shared types) it points to.
2. **A user story or description from the user.** Write numbered criteria (`AC1`, `AC2`, …) that are observable: an action and an expected outcome.
3. **No written source.** Run the `amikoo-explore` skill on the flow, then write criteria from what the app does now.

For 2 and 3, mark the source at the top of the plan (`Source: user story` / `Source: exploration of <url> on <date>`) and **show the criteria to the user and wait for confirmation** before finishing. Criteria taken from exploration describe current behavior, which may include bugs.

Combine sources when one isn't enough. Exploration shows what users actually experience; the application source shows implementation detail (validation rules, error branches, permissions, routes the UI doesn't link to); existing tests show what is already covered. Use all three to find critical flows, edge cases and gaps, and be as complete as the evidence allows.

If there isn't enough to go on (no spec, no running app to explore, no source in the repo), tell the user what's missing and stop. Never invent flows, behaviors or expected values the evidence doesn't support.

## 2. Write the plan

Follow `references/plan-format.md`.

- Cover every AC: the happy path, its edge cases, validation and failure handling, permissions, and every UI state the source lists (empty, loading, error). Order cases by product risk: flows that lose data, money or access first.
- Pick the lowest level that proves the AC: unit for pure logic, API for request rules and validation, e2e only for user flows across the UI.
- For each e2e case, list the role and accessible name of every element it acts on or asserts. Take them from the spec, or from an `amikoo-explore` snapshot of the current app. Never invent a selector.
- Test data that includes a login names the account's role and the environment variable that holds its password. Never write a credential value into the plan.

## 3. Blocked criteria

If an AC can't be tested as written (vague, contradictory, or a UI element the test needs has no name in the spec), add the question to `qa/blocked.md` (or the project's existing `blocked.md`) and list the AC as blocked in the plan. If every AC is blocked, stop.

## Report

The plan path, the number of cases per level, and the blocked ACs with their questions.

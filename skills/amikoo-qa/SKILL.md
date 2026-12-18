---
name: amikoo-qa
description: Run the full Amikoo testing pipeline for a feature or app — map the repo, audit coverage, plan tests from acceptance criteria, write and run them, triage failures, and report bugs — stopping at each checkpoint that needs a person. Use when asked to test a feature end to end, QA a spec or user story, "add tests and tell me what's broken", or run the whole test pipeline.
---

# Amikoo QA pipeline

Coordinate the Amikoo skills for one `<feature>` and finish with a report a person can act on. Each stage writes files; read and check them before starting the next stage.

## Stages

| # | Skill | Produces | Skip when |
|---|---|---|---|
| 0 | `amikoo-setup` | `.amikoo/`, project info | `.amikoo/` exists and setup's `next` was empty |
| 1 | `amikoo-repo-map` | `qa/REPO_MAP.md` | the map exists and covers the affected modules |
| 2 | `amikoo-coverage` (scoped to the feature) | `qa/TEST_COVERAGE_MAP.md` | — |
| 3 | `amikoo-test-plan` | `qa/plans/<feature>.md` | the plan exists and the spec hasn't changed since |
| 4 | `amikoo-write-tests` | test files, results per AC | — |
| 5 | `amikoo-triage` | `qa/reports/<feature>-triage.md`, repaired tests | every suite passed |
| 6 | `amikoo-failure-report` | `qa/reports/<feature>-report.md`, bug files | no open failures |
| 7 | `amikoo-coverage` again | updated map with the new tests | — |

If your tool supports subagents and the Amikoo agents are installed, hand stages to them to keep snapshots and logs out of the main conversation: the repo mapper (1), the coverage auditor (2, 7), the test designer (3, 4), the test fixer (5) and the failure reporter (6). Otherwise run each skill directly.

## Checkpoints — stop and ask the user

- After 3, when the criteria came from a user story or exploration rather than a spec: show them and wait for confirmation.
- Whenever `qa/blocked.md` gets a new question that blocks a stage.
- Before 4, if the feature isn't built yet.
- When an `env` failure stops the suite from running: name the dependency and what's needed.

## Rules

- Run every stage. Skip one only when its **Skip when** condition holds, and name the file that shows it in the progress update. `—` means the stage always runs, and a size judgment ("the change is small") is never a reason. Stage 7 runs even when stage 2's map was fresh: it records the tests stage 4 added.
- Never edit application code, specs or contracts. App bugs are reported, not fixed.
- Ground every statement in a file you read or a run you made. If a stage couldn't run, say which and why; never fill the gap with a guess.
- At each checkpoint, give the user concrete options (for example: confirm criteria / edit them / stop) rather than an open question.
- Keep the feature name, spec path, plan path and the latest run folder in every progress update, so the work can resume from the plan path if the session ends.

## Report

Lead with product impact: what looks broken from a user's point of view. Then:
- The spec or criteria source.
- Stages: each one run or skipped, and for a skipped one the file that met its condition.
- Each suite's totals from the full run, and after repairs (the triage's `After repairs:` line). Say the suite passes only when that line shows it.
- Bugs found, with their files.
- Open questions.
- Coverage gaps that remain.

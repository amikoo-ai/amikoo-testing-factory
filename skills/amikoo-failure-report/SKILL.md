---
name: amikoo-failure-report
description: Turn an Amikoo triage into a failure report and one bug file per app bug — totals, expected vs actual quoted from the spec, steps to reproduce, evidence paths, suspected owner, and the tests that were repaired. Use after amikoo-triage, or when asked for a test failure report, bug report, QA summary, or bug tickets from failing tests.
---

# Amikoo failure report

Write `qa/reports/<feature>-report.md` and the bug files, from the triage and nothing else. Report only what the evidence shows.

## Before you start

- Input: `qa/reports/<feature>-triage.md` and the evidence it links. If there is no triage, run the `amikoo-triage` skill first. Running as the Amikoo failure reporter agent, which can't run tests or edit files, stop instead and say the triage is missing.
- Take totals and evidence only from the triage: its full run, and its `After repairs:` run, the full suite rerun at the end of triage. Other runs in `.amikoo/runs/` are reruns of single tests.

## Steps

1. Write the report — format in `references/report-format.md`:
   - First line: the full-run totals from the triage. Second line: the triage's `After repairs:` totals and run folder, or what the triage says instead (nothing was changed, or the suite wasn't rerun). Never write that the suite passes unless that line shows it.
   - One section per open failure, app-bugs first, then needs-decision, flaky, env. Lead each with the product impact (what a user can't do or sees wrong), then the failing test and the cause.
   - One table of tests repaired during triage.
2. For each **app-bug**, write a bug file:
   - If the project has a task or issue template (`tasks/TEMPLATE.md`, `.github/ISSUE_TEMPLATE/`), follow it and put the file where the project keeps tasks.
   - Otherwise write `qa/bugs/<feature>-<short-slug>.md` using the bug format in the reference.
   - Every bug ends with `Done when: <failing test name> passes`.
   - Open issues in a tracker (GitHub, Jira, Slack…) only if the user asks, and confirm with them before each write.
3. For each **needs-decision**, add the question to `qa/blocked.md` (or the project's existing `blocked.md`), quoting the spec text that is ambiguous.

## Suspected owner

Name the module and its path (from `qa/REPO_MAP.md` if present): frontend, backend, a specific package. Say why, from the evidence: the API response was already wrong → backend; the response was right but the page shows otherwise → frontend. If the evidence doesn't tell, say "unclear" and what would settle it.

## Rules

- Never copy a credential value (password, token, API key) into the report or a bug file, even when a test or config hard-codes it: give the file and line, or the environment variable the code reads. Steps to reproduce name the account by its role and the variable that holds its password ("log in as the admin user, `ADMIN_PASSWORD`").
- Only write under `qa/`, and the project's tasks or blocked file when it has one.
- Never change tests or application code.
- Every count comes from the triage or from items you have already written. Don't estimate or round, and don't put a count in a heading above a list you haven't written yet.
- Use hedged wording where the evidence is partial: "appears to", "I don't see evidence of".

## Report

The report path, the bug files created, the questions added, the totals line, and the after-repairs line.

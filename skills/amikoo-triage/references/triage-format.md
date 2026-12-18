# Triage file format

`qa/reports/<feature>-triage.md`. Every `<placeholder>` is filled from the project, the run and the evidence:

```markdown
# Triage: <feature>

Full run: .amikoo/runs/<stamp> (e2e), `<unit or API test command>` output in the same folder (api)

- e2e: <passed> passed, <failed> failed, <flaky> flaky
- api: <passed> passed, <failed> failed

After repairs: .amikoo/runs/<stamp> — e2e: <passed> passed, <failed> failed, <flaky> flaky

## <test title>
- Test: <spec file> › <describe> › <test title>
- AC: AC<n> — <spec file>
- Reproduced: alone .amikoo/runs/<stamp>: failed; 3 repeats .amikoo/runs/<stamp>: failed 3/3
- Evidence: `Expected: "<text from the spec>" Received: ""` at <spec file>:<line>;
  .amikoo/runs/…/test-results/…/error-context.md, test-failed-1.png
- Why: <what the spec requires>; <what the page or response shows instead>. <app file> <what the code does>.
- Classification: app-bug (Product Defect)
- Changed: none

## <test title>
- Reproduced: alone .amikoo/runs/<stamp>: failed; 3 repeats .amikoo/runs/<stamp>: failed 3/3
- Evidence: error-context.md shows <role> "<name>" where the test expected it; capture shows no network failures or console errors.
- Files checked: <spec file> (not affected), <page object file> (affected)
- Why: `<old locator>` no longer matches; the snapshot at failure shows <role> "<name>" in the same place.
- Classification: test-bug (Test Defect)
- Changed: in <page object file>, replaced `<old locator>` with `getByRole('<role>', { name: '<name>' })` (alternative: `<the same locator scoped to its container>`); passed alone and 3/3 repeats.
- Assertion check: <snapshot id>: 0 violations, 0 needing justification; 1 locator changed (`<the assertion that uses it>` kept).
```

Rules:

- Totals come from the full run only.
- `After repairs:` is the full run after the last repair (step 3), or `none: nothing was changed`. It is the only run that can show the suite passes.
- Every entry has `Reproduced:` with the run folder and result of the run alone and of the repeated run. `Reproduced: not run — <why>` only for an env failure that keeps the test from running.
- `AC:` cites the spec file and item (`<spec file> #<item>`). When no spec covers the behavior, write `AC: none found — searched specs/, docs/, qa/plans/` with the paths you actually searched.
- Evidence paths point into `.amikoo/runs/`, which is gitignored. Quote the error line in the file so the triage still makes sense without it.
- `Why:` comes before `Classification:` — reason from the evidence, then conclude.
- Add the Amikoo group in brackets: Product Defect or Test Defect (see classification.md).
- `Changed:` is `none` for every class except test-bug and spec-change.
- For a test-bug, `Files checked:` lists the test and each file it imports, marked affected or not affected.
- For a test-bug or spec-change, `Assertion check:` gives the snapshot id and the result of the last `check`, and each needs-justification finding with its reason: the spec commit, or the user's approval.

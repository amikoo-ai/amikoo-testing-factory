# Report and bug formats

## `qa/reports/<feature>-report.md`

Every `<placeholder>` is filled from the project, the run and the triage.

```markdown
<passed> passed, <failed> failed (<n> app bugs, <n> flaky, <n> env, <n> needs decision); <n> tests repaired during triage.
After repairs: <passed> passed, <failed> failed, <flaky> flaky (.amikoo/runs/<stamp>)

# Failure report: <feature>

## App bug — <what is wrong, as a user would say it>
- Impact: <what users can't do, or what goes wrong for them and their data>
- Violated: AC<n> in <spec path>
- Expected: "<quoted from the spec>"
- Actual: <what the app does instead>
- Steps to reproduce:
  1. Open <URL>
  2. <action, with the exact input>
  3. <action>
- Evidence: test <spec file> › <describe> › <test title>; error line `<first error line>`; .amikoo/runs/…/test-failed-1.png
- Suspected owner: <frontend | backend | …> (<file>) — <the observation that points there, such as the status an endpoint returned>
- Bug file: qa/bugs/<feature>-<short-slug>.md

## Needs decision — AC<n>: …
- Question: …  (added to qa/blocked.md)

## Repaired tests

| Test | What changed | Why |
|---|---|---|
| <describe › test title> | `<old locator>` → `getByRole('<role>', { name: '<name>' })` | <what changed in the app>; <what the spec names it> |
```

## Bug file (when the project has no template)

```markdown
# <short title>

Type: Product Defect
Impact: <what a user can't do or sees wrong>
Owner: <module or team> (suspected)
Feature: <feature> — AC<n> in <spec path>
Expected: <quoted from spec>
Actual: <observed>
Steps to reproduce:
1. …
Evidence: <test name>, <error line>, <screenshot path>
Done when: <failing test name> passes
```

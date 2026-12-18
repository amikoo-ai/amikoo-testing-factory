# Migration report format

`qa/reports/<suite>-migration.md`, written in the last unit, after the full Playwright run and the parity check. Every `<placeholder>` is filled from the migration.

```markdown
# Migration report: <suite>

Plan: qa/migration/<suite>-plan.md
Source: <framework>, <n> tests in <n> spec files (unchanged, still in `<source folder>/`)
Target: Playwright Test (TypeScript), `<target folder>/`, <n> tests
Full run: .amikoo/runs/<stamp>: <passed> passed, <failed> failed, <flaky> flaky
Parity: <migrated> of <migratable> source tests migrated; <n> skipped in source

## Needs attention
- **Failing (app no longer matches the source assertion):** <describe › test title>: `Expected: "<expected>" Received: "<actual>"` (<target spec file>:<line>). Hand to triage.
- **Locators that need a test id:** <element> on <route> (uses `<attribute selector used>`).

## Parity
| Source test | Playwright test | Assertions (source → target) | Result |
|---|---|---|---|
| <spec file> › <describe> › <test title> | <target spec file> › <describe> › <test title> | 2 → 2 | pass |
| <spec file> › <describe> › <test title> | — | 1 → — | skipped in source |
| <spec file> › <describe> › <test title> | <target spec file> › … › <test title> | 2 → 1 | pass (one assertion moved into `<PageObject>.<method>`) |

## Changes from the source suite
- Locators rewritten from the current app by Amikoo's test rules (role, label, text, test id); no source selector was carried over.
- Fixed waits removed: <n>. Each replaced by a wait for its condition.
- Login once per run through `storageState` instead of in every `beforeEach`.
- Order dependence removed: `<spec file> › <test title>` relied on data from the previous test; it now creates its own.
- Retries: not carried over (source had `<retries setting>`).

## Run it
- `npm run <script name>` (or `npx playwright test`)
- Env variables: `<ENV_NAME>`, …

## The old suite
Nothing in it was changed. When you trust the new suite, you can remove: `<source folder>/`, `<source config file>`, `<source env file>`, the `<framework>` dev dependency, the `<old scripts>` scripts, and the `<framework>` job in `<CI workflow file>`.
```

Rules:

- Totals come from the full Playwright run only, never from a batch run or a filtered rerun.
- The parity line is the parity check's `matched` of `migratable` (source tests that aren't skipped), plus its `skippedInSource` count; list every source test in the table with its result: `pass`, `fail`, `flaky`, `skipped in source`, `blocked`, `out of scope`.
- When the parity check showed an assertion gap, the table shows both counts and the entry explains it (for example, the assertion moved into a page object method).
- Lead with what needs a person: failing tests, blocked tests, missing test ids, open questions.
- Evidence paths point into `.amikoo/runs/`, which is gitignored; quote the error line so the report makes sense without it.
- The last section always lists what the user could remove, and states that nothing was removed.

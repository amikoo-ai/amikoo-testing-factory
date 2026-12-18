# Migration plan format

`qa/migration/<suite>-plan.md`. It is the migration's only state: anyone (or any later session) must be able to continue from it alone. Every `<placeholder>` is filled from the suite being migrated.

```markdown
# Migration plan: <suite>

Status: confirmed (<date>, by the user)
Source: <framework and version>, `<source folder>` and `<source config file>`: <n> tests in <n> spec files (<n> skipped), <n> custom commands, <n> page objects
Inventory: `inventory.mjs <source folder> --framework <cypress|selenium>` → .amikoo/migration/inventory-<stamp>.json (reuse the same folder and `--framework` for the parity check)
Target: Playwright Test (TypeScript), `<target folder>/`, config `playwright.config.ts`
App: <base URL>, started by `webServer` (`<start command>`) or already running

## Decisions
- Target folder `<target folder>/`, with its own `tsconfig.json` (root tsconfig includes Cypress types)
- `testIdAttribute: '<attribute the app uses, e.g. data-cy>'`; test ids are used only where the test rules allow
- Browsers: <browsers> (<why, e.g. what the source suite ran>)
- Retries: none (source `<retries setting>` not carried over, user's decision)
- Env: `Cypress.env('<key>')` → `process.env.<ENV_NAME>`; `<key>` from cypress.env.json → `process.env.<ENV_NAME>`
- New script `<script name>` = `playwright test`; existing scripts unchanged

## Foundation
| Source | Target | Status |
|---|---|---|
| <source config file> (baseUrl, viewport) | playwright.config.ts | done |
| <support file>: `<login command>` (cy.session) | <target folder>/auth.setup.ts + storageState | done |
| <source page object file> | <target folder>/pages/<PageObject>.ts | done |
| <source fixture data file> | <target folder>/data/<file> | done |

## Batch 1: <feature or folder> (done)
| Source test | Target | Status | Notes |
|---|---|---|---|
| <spec file> › <describe> › <test title> | <target spec file> | done | `cy.wait(2000)` replaced by `toHaveURL('<route>')` |
| <spec file> › <describe> › <test title> | <target spec file> | failing | `Expected: "<expected text>" Received: "<actual text>"`, for triage |
| <spec file> › <describe> › <test title> | — | skipped in source | `it.skip` |

## Batch 2: <feature or folder> (todo)
| Source test | Target | Status | Notes |
|---|---|---|---|
| <spec file> › <describe> › <test title> | <target spec file> | todo | intercept + alias wait → waitForResponse |

## Risks
| Pattern | Where | Handling |
|---|---|---|
| fixedWait (<n>) | <spec file>:<line>, … | Removed; wait for the condition each one stood for |
| intercept stub with fixture (<n>) | <spec file>:<line>, … | `page.route` + `fulfill({ json })` in the same tests only |
| conditional on DOM (<n>) | <spec file>:<line> | <how the test makes the state certain, e.g. set it up through the API> |

## Locators that need a test id
| Element | Page | Used instead | Suggested |
|---|---|---|---|
| <element, e.g. an icon-only button with no label> | <route> | `<attribute selector used>` | add an `aria-label` or a test id |

## Open questions
- None
```

Rules:

- `Status:` is `draft` until the user confirms the plan, then `confirmed` with the date.
- One row per source test, in its batch, named `<file> › <title path>` as the inventory gives it.
- Row statuses: `todo`, `done` (written, run, passed alone and 3/3 repeats), `failing` (written and run; quote the first error line), `blocked` (say what is needed), `skipped in source`, `out of scope` (say why).
- A batch heading says `(todo)`, `(in progress)` or `(done)`. Work on one batch at a time.
- Never write a credential value in the plan: env variable names only.

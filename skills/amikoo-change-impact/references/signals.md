# What the impact script looks at

`scripts/impact.mjs` reads the diff, the project's import graph and the Playwright test code. It never runs a test. Every selected test carries one or more reasons; this page says what each means and how far to trust it.

## Changed files, by kind

| Kind | Examples | Effect |
|---|---|---|
| `app` | components, pages, server routes, services | Source of signals; followed through the import graph |
| `app-text` | locale files (`locales/`, `i18n/`, `messages/` JSON) | UI text signals from the values; the changed keys (`<section>.<key>`) lead to the code that uses them. The file's importers aren't followed: through the translation helper, that would be every page |
| `app-style` | CSS, SCSS | Noted only: functional tests rarely catch visual changes |
| `test` | Playwright spec files | The changed tests are selected (only the tests whose lines changed, when that's clear) |
| `test-support` | page objects, fixtures, helpers the specs import | Selects the tests that use the changed member, fixture or helper (see below); a file most tests use means run everything |
| `test-config` | `playwright.config.*`, global setup | Run everything |
| `dependencies` | `package.json` dependency versions, lockfiles | Run everything |
| `build-config` | `tsconfig`, Vite, Next, webpack, Babel, Tailwind config, Dockerfile | Run everything |
| `env` | `.env*` | Run everything |
| `contract`, `spec` | OpenAPI, GraphQL, `.feature`, `specs/*.md` | Not matched to tests; read them in step 2, they say what *should* change |
| `ci`, `docs`, `asset`, `other` | workflows, Markdown, images | Ignored for selection |

An app file that at least half the app imports (and at least 20 files), such as a layout, an API client or auth middleware, also means run everything.

A TypeScript file where only types changed (`type`, `interface`, `import type`) isn't followed to its importers: nothing changes at run time. Type-only imports never count as dependencies. Changed lines that are only comments or blank are ignored.

## Signals in the changed lines

- **UI text**: JSX text, `aria-label`, `placeholder`, `title`, `alt`, `label`, keys like `message:` or `error:`, `toast(…)`-style calls, locale values, and other prose-like strings. Text only counts as **removed** when it's gone from the whole file and from the app source (moved text isn't removed). When a diff hunk removes and adds the same number of texts, they're paired as a **replacement** ("Save" → "Save changes").
- **Test ids**: `data-testid`, `data-test`, `data-cy`, `data-qa`.
- **Routes**: `path:` and `path=` in router config, `app.get('/x')`-style server routes, Nest-style decorators. File-based routes (Next, Nuxt, SvelteKit, Remix, Astro) only when the project depends on that framework. A route or API path on both sides of a file's diff only had its line edited, so it isn't counted as changed.
- **API paths**: strings like `/api/...`, `/v1/...`, `/graphql`.
- **Handlers**: a change inside a route handler (`app.delete('/api/<resource>/:id', …)`, Express-style routers, NestJS `@Get` methods) changes that endpoint even when its route line is untouched. So does a change to code the handler uses: a function in the same file, or a function or constant imported from another module, followed up to four modules.

## Reasons a test is selected

| Reason | Means | Trust |
|---|---|---|
| uses text "X" that the change removed / replaced with "Y" | The test (or a page object it uses) looks for text the app no longer shows | High. Marked **likely to break** unless the new text still contains what the test looks for, since Playwright's default text matching is substring and case-insensitive (`name: 'Save'` still finds "Save changes") |
| uses test id "X" that the change removed | Same, for a test id | High; likely to break |
| uses /path whose definition the change removed | The test opens or calls a route the change deleted or renamed | High; likely to break |
| uses /path whose definition changed | A route definition the test uses was edited | Medium |
| opens /path, which renders changed code | The test visits a page whose component imports the changed file | Medium: the page uses the code, the test may not exercise the changed part |
| uses text "X" added or moved by the change | The test interacts with UI the change touched | Medium |
| imports changed file | The test imports app code directly (constants, component tests) | High |
| calls METHOD /path, whose handler changed | The test, or a helper or fixture it uses, calls that endpoint (`request.post('/api/<resource>')`, `page.route`) | High for a change in the handler body; medium through shared code |
| opens /path, which calls METHOD /path … whose handler changed | A page the test opens calls the endpoint (`fetch(`/api/<resource>/${id}`, { method: 'DELETE' })`) | Medium: the page uses the endpoint, the test may not trigger that call |
| opens /path, which uses "key" from a locale file | The page uses a translation key whose text changed or was added | Medium |
| changed in this change set | The test itself changed | High: run it |
| uses a page object or fixture changed in this change set | Selects the test files that import it or name its export or fixture | High |

### Page objects, fixtures and helpers

A hit in support code is traced to the tests that reach it, and the reason names where: `(in <page object file>:<line>, <PageObject>.<member>)`.

- **Page-object member** (a locator assigned in the constructor, a field, getter or method): the tests that use a `test.extend` fixture creating the class (`<fixture>: async ({ page }, use) => use(new <PageObject>(page))`) and touch that member as `<fixture>.<member>`, or another member that uses it (a method that calls `this.<member>`). Tests that construct the class themselves count the same way. Hooks count for the tests they run for: a `beforeEach` calling `<fixture>.goto()` selects its whole `describe`.
- **Helper** (an exported function in a support file): the tests that call it, and the tests reaching other support code that calls it.
- **Fixture**: the tests that destructure it; every test of the files that use an `auto` fixture.
- When none of that resolves, the script falls back to the files that use the support file by name, then to every test file importing it, and says "low confidence". It never drops to nothing because of a naming pattern it doesn't know.

## Known limits

- Static and heuristic: no type checking, no runtime. Dynamic imports with computed paths, text built at runtime, and i18n keys whose text lives outside the repo aren't seen.
- Locators with `exact: true` break on any text change, even when the new text contains the old one; the script doesn't read locator options.
- Backend changes reach tests through the handlers that use them, then through API path strings in tests and in pages. Routes mounted under a prefix (`app.use('/api', router)`), handlers registered from a table, GraphQL resolvers and RPC calls aren't matched; neither is a page whose API call builds its URL at run time.
- Page-object members are matched by name on the fixture variable (`<fixture>.<member>`). A page object passed into a helper, or a member read through destructuring (`const { <member> } = <fixture>`), isn't followed.
- Path aliases resolve from `tsconfig.json`/`jsconfig.json` `paths` at the project root only.
- With `--pr` or a `--range` that doesn't end at HEAD, imports and tests are read from the working tree, which may differ from the change's end state. The script warns when that happens.

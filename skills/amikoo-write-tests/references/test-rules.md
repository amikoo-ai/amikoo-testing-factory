# Test rules

These apply to every test Amikoo writes or repairs. The goal is code that fits this project and holds up over time, not generic boilerplate.

## Match the project first

- Before writing, read the existing tests, page objects, fixtures, helpers, config and imports. Follow their structure, style and naming when they are sound.
- Don't introduce a new pattern when a robust one exists. If you see something that causes flakiness (fixed waits, CSS selectors, shared state), finish the task in the project's style and then offer the upgrade separately; don't rewrite unrelated tests on your own.
- Reuse existing fixtures, page objects and helpers instead of re-implementing them.

## Structure: Page Object Model by default

- When the project has no clear structure, or you're starting fresh, use the Page Object Model: selectors and page interactions live in page (or component) classes; spec files hold the flow and its assertions, not raw locators.
- Extend existing page objects, and add new ones for new screens or components, instead of inlining selectors in tests.
- If the project deliberately uses another structure (fixtures only, screenplay, plain specs), match it.

## Naming and placement

- Name files and tests after the behavior or flow they cover, using the project's conventions (folder layout, file suffix, `describe`/`test` titles that read as behavior).
- Don't prefix test names with acceptance-criterion IDs or ticket numbers (`AC3: …`, `JIRA-123 …`) unless the project's existing tests already do. The test plan links each test to the criterion it covers.
- Put new files where similar tests already live.

## Selectors

Prefer stable, user-facing locators, in this order:

1. `getByRole(role, { name })` — the accessible name from the spec, plan, or an exploration snapshot.
2. `getByLabel(...)` for form fields, `getByPlaceholder(...)` when there is no label.
3. `getByText(...)` for static content the spec names.
4. `getByTestId(...)` when the element has no stable role, name or text.

- Target only the intended element. Playwright's strict mode fails when a locator matches several elements; never silence that with `.first()` unless the first one is genuinely the one you mean.
- Scope inside a container before reaching for an index: `page.getByRole('list', { name: '<list name>' }).getByRole('listitem').filter({ hasText: <item text> })`. Use `.nth()` only when the order is part of the behavior and stable.
- Never CSS tied to DOM depth or generated class names, `nth-child`, or XPath. Never text the spec doesn't contain or the app doesn't show.

## Waiting

- Rely on Playwright's auto-waiting and web-first assertions: `await expect(locator).toBeVisible()`, `toHaveText`, `toHaveCount`, `toHaveURL`.
- No fixed waits (`waitForTimeout`, sleeps) and no manual polling loops.
- When the outcome depends on a request, wait for it around the action: `const res = page.waitForResponse(...)`, act, `await res`.

## Data and isolation

- Each test creates the data it needs (through the API or a fixture), passes alone and in any order, and never depends on another test's state.
- Use stable or seeded data. Add a unique suffix when the app shares state between tests.
- Don't assert on volatile values (current time, generated IDs, random content); assert their format or presence instead.
- Clean up in `afterEach` only when leftover data would break other tests.

## Assertions

- Assert the outcome the criterion states, with the exact values the spec gives (status code, message text, count, order).
- One behavior per test. Several `expect`s are fine when they prove the same behavior.
- Never: `test.skip`, `test.fixme`, retries added to pass, loosened expected values, `try/catch` around assertions.

## Config, URLs and secrets

- Navigate with paths relative to `baseURL` (`page.goto('/login')`); never hard-code hosts or environments.
- Read credentials and keys from environment variables (`process.env.APP_PASSWORD`), following the project's existing env pattern. Never hard-code them in a test, fixture or config.

## Comments

Briefly comment the purpose of each major step in a flow and any non-obvious logic. Keep comments accurate to the code; don't narrate obvious lines.

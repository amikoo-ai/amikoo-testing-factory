# Cypress → Playwright

How Cypress concepts become Playwright code. **Selectors are not in this table on purpose:** `cy.get('<selector>')`, `cy.contains(...)`, `data-cy` and XPath only tell you which element a step means. The locator in the new test comes from the current app, following the test rules (role and name, label, placeholder, text, test id).

`locator` below stands for that new locator.

## The model changes

- **Commands are queued in Cypress, awaited in Playwright.** Every Playwright action and assertion is `await`ed. Values come back directly: `cy.get(...).invoke('text').then(t => …)` becomes `const t = await locator.textContent()`, but prefer asserting with `expect(locator).toHaveText(...)`.
- **Retry-ability.** Cypress retries queries and `.should`; Playwright auto-waits for actions and retries web-first `expect` assertions. A plain `expect(await locator.textContent())` doesn't retry: use web-first assertions.
- **Test isolation.** Playwright gives each test a fresh context. Tests that relied on state from a previous `it` (common with `testIsolation: false`) must create their own state.
- **One origin rule gone.** Playwright crosses origins freely: `cy.origin` blocks become plain steps.

## Navigation and actions

| Cypress | Playwright |
|---|---|
| `cy.visit('/path')` | `await page.goto('/path')` (relative to `baseURL`) |
| `cy.reload()`, `cy.go('back')` | `await page.reload()`, `await page.goBack()` |
| `.click()`, `.dblclick()`, `.rightclick()` | `await locator.click()`, `.dblclick()`, `.click({ button: 'right' })` |
| `.type('text')` | `await locator.fill('text')`; `pressSequentially` only when key-by-key input matters |
| `.type('{enter}')`, `{esc}`, `{selectall}{backspace}` | `await locator.press('Enter')`, `'Escape'`; `fill('')` to clear |
| `.clear()` | `await locator.clear()` |
| `.check()`, `.uncheck()` | `await locator.check()`, `.uncheck()` |
| `.select('Label')` | `await locator.selectOption({ label: 'Label' })` (or the value) |
| `.trigger('mouseover')`, `.realHover()` | `await locator.hover()` |
| `.trigger('dragstart')…` | `await source.dragTo(target)` |
| `.scrollIntoView()`, `cy.scrollTo` | Usually not needed (actions scroll); `locator.scrollIntoViewIfNeeded()`, `page.mouse.wheel` if the behavior is about scrolling |
| `.focus()`, `.blur()` | `await locator.focus()`, `await locator.blur()` |
| `.selectFile('path')`, `.attachFile(...)` | `await locator.setInputFiles('path')` |
| `.within(() => …)` | Scope the locators: `const form = page.getByRole('form', { name: … }); form.getByRole(…)` |
| `.as('x')` + `cy.get('@x')` (element) | A `const` holding the locator |
| `cy.wrap(value)` | Use the value directly |
| `cy.viewport(w, h)` | `test.use({ viewport: { width, height } })` or `page.setViewportSize` |
| `cy.log('…')` | Drop it, or wrap the steps in `test.step('…', …)` |
| `cy.screenshot()` | Drop it: the config takes screenshots on failure. Keep only if the test is about a screenshot |

## Assertions

Keep the expected values exactly. `locator` is the new locator, not the old selector.

| Cypress | Playwright |
|---|---|
| `.should('be.visible')`, `'not.be.visible'` | `await expect(locator).toBeVisible()`, `.toBeHidden()` |
| `.should('exist')`, `'not.exist'` | `await expect(locator).toHaveCount(1)` (or `toBeAttached()`), `.toHaveCount(0)` |
| `.should('have.text', 't')`, `'contain'`/`'contain.text', 't'` | `toHaveText('t')`, `toContainText('t')` |
| `.should('have.value', 'v')` | `toHaveValue('v')` |
| `.should('have.length', n)` | `toHaveCount(n)` |
| `.should('have.attr', 'a', 'v')` | `toHaveAttribute('a', 'v')` |
| `.should('have.class', 'c')` | `toHaveClass(/\bc\b/)`, only when the class is the behavior; prefer the visible effect |
| `.should('be.checked')`, `'be.disabled'`, `'be.enabled'`, `'be.focused'` | `toBeChecked()`, `toBeDisabled()`, `toBeEnabled()`, `toBeFocused()` |
| `.should('be.empty')` | `toBeEmpty()` |
| `.should('have.css', 'p', 'v')` | `toHaveCSS('p', 'v')`, only when styling is the behavior |
| `.should(…).and(…)` | One `expect` per condition |
| `cy.url().should('include', '/x')`, `'eq'` | `await expect(page).toHaveURL(/\/x/)`, `toHaveURL('…')` |
| `cy.title().should('eq', 't')` | `await expect(page).toHaveTitle('t')` |
| `.should(($el) => { expect(…) })` | Web-first `expect`s for each condition; `expect.poll` for a computed value |
| `expect(x).to.equal(y)` on plain values | `expect(x).toBe(y)` / `toEqual(y)` |

## Waiting

| Cypress | Playwright |
|---|---|
| `cy.wait(2000)` | **Remove.** Find what the wait was for (a request, a spinner, a toast) and wait for that: `await expect(…).toBeVisible()`, `toBeHidden()`, `waitForResponse` |
| `cy.wait('@alias')` (network) | `const res = page.waitForResponse(r => r.url().includes('/api/x') && r.request().method() === 'POST');` before the action, `await res` after |
| `cy.wait('@alias').its('response.statusCode').should('eq', 201)` | `expect((await res).status()).toBe(201)` |
| `{ timeout: 20000 }` on a command | `expect(locator).toBeVisible({ timeout: 20000 })` only if the app is really that slow; otherwise rely on the config's timeouts |
| `defaultCommandTimeout` | `expect.timeout` / `use.actionTimeout` in the config, only if the plan says so |

## Network

| Cypress | Playwright |
|---|---|
| `cy.intercept('GET', '/api/x').as('x')` used only to wait | `page.waitForResponse(...)` around the action |
| `cy.intercept('GET', '/api/x', { fixture: 'x.json' })` or `{ body }` (stub) | `await page.route('**/api/x', route => route.fulfill({ json: data }))` before the action |
| `cy.intercept(..., { statusCode: 500 })` | `route.fulfill({ status: 500, … })` |
| `cy.intercept(..., req => { req.reply(…) / req.continue(…) })` | `page.route(…, route => route.fulfill(…) / route.continue(…))`; `route.fetch()` to modify a real response |
| `cy.request(...)` | The `request` fixture: `await request.post('/api/x', { data })`, and `expect(res.ok()).toBeTruthy()` |
| `cy.server()` / `cy.route()` (Cypress < 7) | Same as `cy.intercept` |

Keep stubs only where the source test stubbed. Don't add stubs to make a test pass.

## Hooks, sessions and data

| Cypress | Playwright |
|---|---|
| `before`, `beforeEach`, `after`, `afterEach` | `test.beforeAll`, `test.beforeEach`, … inside the same `test.describe` |
| Login in `beforeEach`, a `cy.login` command, `cy.session` | A setup project that logs in once and saves `storageState`; tests use it through the config. Use a fixture when tests need different users |
| `Cypress.Commands.add('x', …)` | A page object method or a custom fixture (`test.extend`), never a global |
| `Cypress.Commands.overwrite(...)` | Write the behavior where it's used; flag in the plan if it changed every command (e.g. `visit` adding a header → `use.extraHTTPHeaders`) |
| `cy.fixture('user.json')` | `import user from './data/user.json'` (or `fs.readFileSync`) in the target folder; copy the data file, it's test data not a secret |
| `cy.task('db:seed')` | Call the Node code directly from a fixture or `beforeAll`; read `setupNodeEvents` to find what the task did |
| `Cypress.env('X')`, `cypress.env.json` | `process.env.X` (name agreed in the plan); never copy values |
| `Cypress._`, `Cypress.$`, `Cypress.Promise` | Plain JavaScript |

## Browser APIs

| Cypress | Playwright |
|---|---|
| `cy.window().then(win => …)` | `await page.evaluate(() => …)`; only for what can't be observed through the UI |
| `cy.stub(win, 'open')` to catch a new tab, or removing `target="_blank"` | `const popup = page.waitForEvent('popup')`, click, `await popup` |
| `cy.on('window:alert' / 'window:confirm', …)` | `page.once('dialog', d => d.accept())` before the action; assert `d.message()` |
| `cy.clock()`, `cy.tick(ms)` | `await page.clock.install()`, `await page.clock.runFor(ms)` (or `fastForward`) |
| `cy.stub` / `cy.spy` on app functions | `page.exposeFunction` / `page.addInitScript`; flag in the plan if it's deep stubbing of app internals |
| `cy.get('iframe').its('0.contentDocument.body')…`, `cypress-iframe` | `page.frameLocator(…)` (or `locator.contentFrame()`) then the new locators |
| `cy.readFile`, `cy.writeFile` | `fs` in Node |
| Downloads checked with `cy.readFile('cypress/downloads/…')` | `const download = page.waitForEvent('download')`, click, `await (await download).path()` |

## Conditional testing

`cy.get('body').then($body => { if ($body.find(…).length) … })` makes a test depend on what happens to be on the page. Find what decides the branch (data, a feature flag, a first-visit banner) and set it up so the test is deterministic. If that's not possible, write the branch with `if (await locator.isVisible())` and note it in the plan as a risk.

## Config

| Cypress | Playwright config |
|---|---|
| `baseUrl` | `use.baseURL` |
| `viewportWidth` / `viewportHeight` | `use.viewport` |
| `retries` | `retries`, only if the user agreed (see the plan's decisions) |
| `specPattern` | `testDir` / `testMatch` for the new folder |
| `video`, `screenshotOnRunFailure` | `use.video`, `use.screenshot: 'only-on-failure'` |
| `chromeWebSecurity: false` | Usually not needed; `use.bypassCSP` only if the app needs it |
| `env` | `process.env` names, set by the user's shell or CI |
| `--browser` in scripts | `projects` with the agreed browsers |

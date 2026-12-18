# Selenium (selenium-webdriver) → Playwright

How `selenium-webdriver` code in JavaScript or TypeScript becomes Playwright code. **Selectors are not in this table on purpose:** `By.css`, `By.xpath`, `By.id`, `By.name`, `By.className`, `By.linkText` and `{ css: … }` only tell you which element a step means. The locator in the new test comes from the current app, following the test rules (role and name, label, placeholder, text, test id).

`locator` below stands for that new locator.

## The model changes

- **No driver to manage.** Playwright Test creates the browser, context and `page` for each test. Driver factories, `new Builder()…build()`, `before`/`after` hooks that start and `quit()` the driver, and capability objects all go away; browsers and options move to the config's `projects` and `use`.
- **Auto-waiting.** Actions wait for the element to be attached, visible, stable, enabled and receiving events. Explicit and implicit waits are not translated.
- **Web-first assertions.** `expect(await el.getText()).to.equal('x')` reads once and doesn't retry. Use `await expect(locator).toHaveText('x')`, which retries until the timeout.
- **Locators are lazy.** A `Locator` doesn't find anything until it's used, so page objects hold `Locator` fields instead of `WebElement`s, and there are no stale element errors.

## Navigation and actions

| selenium-webdriver | Playwright |
|---|---|
| `driver.get('https://host/path')` | `await page.goto('/path')` (relative to `baseURL`; the host goes in the config) |
| `driver.navigate().refresh()`, `.back()`, `.forward()` | `page.reload()`, `page.goBack()`, `page.goForward()` |
| `el.click()` | `await locator.click()` |
| `el.sendKeys('text')` | `await locator.fill('text')`; `pressSequentially` only when key-by-key input matters |
| `el.sendKeys(Key.ENTER)`, `Key.TAB`, `Key.chord(Key.CONTROL, 'a')` | `await locator.press('Enter')`, `'Tab'`, `'ControlOrMeta+A'` |
| `el.clear()` | `await locator.clear()` |
| `el.sendKeys('/path/to/file')` on a file input | `await locator.setInputFiles('path/to/file')` |
| `new Select(el).selectByVisibleText('x')`, `selectByValue`, `selectByIndex` | `await locator.selectOption({ label: 'x' })`, `selectOption('value')`; replace index-based choices with label or value |
| `driver.actions().move({ origin: el }).perform()` | `await locator.hover()` |
| `driver.actions().dragAndDrop(a, b).perform()` | `await a.dragTo(b)` |
| `driver.actions().doubleClick(el)`, `contextClick(el)` | `locator.dblclick()`, `locator.click({ button: 'right' })` |
| `driver.executeScript('arguments[0].click()', el)` | `await locator.click()`; if a normal click fails, find out why (overlay, disabled) instead of forcing it |
| `driver.executeScript(...)` for anything else | `page.evaluate(...)`, only for what can't be done or observed through the UI |
| `driver.manage().window().setRect({ width, height })`, `maximize()` | `use.viewport` in the config, or `page.setViewportSize` |
| `driver.takeScreenshot()` | Drop it: the config takes screenshots on failure. Keep only if the test is about a screenshot |

## Assertions

Chai, Node `assert`, Jest `expect` or `should` on values read from the page become web-first assertions. Keep the expected values exactly.

| selenium-webdriver + assertion | Playwright |
|---|---|
| `expect(await el.getText()).to.equal('t')` / `.to.contain('t')` | `await expect(locator).toHaveText('t')` / `toContainText('t')` |
| `expect(await el.getAttribute('value')).to.equal('v')` | `toHaveValue('v')` |
| `expect(await el.getAttribute('a')).to.equal('v')` | `toHaveAttribute('a', 'v')` |
| `expect(await el.isDisplayed()).to.be.true` / `false` | `toBeVisible()` / `toBeHidden()` |
| `expect(await el.isEnabled()).to.be.true` / `false` | `toBeEnabled()` / `toBeDisabled()` |
| `expect(await el.isSelected()).to.be.true` | `toBeChecked()` (checkbox, radio); for an `<option>`, assert the select's `toHaveValue` |
| `expect((await driver.findElements(…)).length).to.equal(n)` | `await expect(locator).toHaveCount(n)` |
| `findElements(…)` returning `[]` to prove absence | `toHaveCount(0)` |
| `expect(await driver.getCurrentUrl()).to.contain('/x')` | `await expect(page).toHaveURL(/\/x/)` |
| `expect(await driver.getTitle()).to.equal('t')` | `await expect(page).toHaveTitle('t')` |
| `expect(await el.getCssValue('p')).to.equal('v')` | `toHaveCSS('p', 'v')`, only when styling is the behavior |
| Loop over `findElements` comparing texts | `await expect(locator).toHaveText(['a', 'b', 'c'])` |

## Waiting

| selenium-webdriver | Playwright |
|---|---|
| `driver.sleep(ms)`, `await new Promise(r => setTimeout(r, ms))` | **Remove.** Find what the pause was for (a request, a spinner, an animation) and wait for that with a web-first assertion or `waitForResponse` |
| `driver.manage().setTimeouts({ implicit: n })` | **Remove.** Playwright auto-waits; timeouts live in the config |
| `driver.wait(until.elementLocated(…))`, `until.elementIsVisible(el)` | Nothing before an action (it auto-waits); `await expect(locator).toBeVisible()` when visibility is the check |
| `until.elementIsNotVisible`, `until.stalenessOf` | `await expect(locator).toBeHidden()` |
| `until.elementTextIs`, `elementTextContains` | `toHaveText`, `toContainText` |
| `until.urlIs`, `urlContains`, `titleIs` | `toHaveURL`, `toHaveTitle` |
| `until.elementIsEnabled` | `toBeEnabled()`, or nothing before a click |
| `driver.wait(async () => …custom condition…)` | Express the condition as a web-first assertion; `expect.poll(() => …)` for a computed value; `waitForResponse` for a request |
| Mocha `this.timeout(60000)` | Nothing, unless the flow is really that long: `test.setTimeout(...)` with a comment saying why |

## Frames, windows and dialogs

| selenium-webdriver | Playwright |
|---|---|
| `driver.switchTo().frame(el or index)` … `defaultContent()` | `const frame = page.frameLocator(…)` (or `locator.contentFrame()`), then the new locators inside it; no switching back |
| `getAllWindowHandles()` + `switchTo().window(handle)` after a click | `const popup = page.waitForEvent('popup')`, click, `const p = await popup` |
| `driver.switchTo().newWindow('tab')` | `const p = await context.newPage()` |
| `driver.switchTo().alert().accept()` / `dismiss()` / `getText()` / `sendKeys()` | `page.once('dialog', d => d.accept(text?))` before the action; assert `d.message()` |
| `driver.close()` on a secondary window | `await p.close()` |

## Cookies, storage and auth

| selenium-webdriver | Playwright |
|---|---|
| Logging in through the UI in `before`/`beforeEach` | A setup project that logs in once and saves `storageState`; tests use it through the config. Use a fixture when tests need different users |
| `driver.manage().addCookie(…)` | `await context.addCookies([...])`, or bake it into `storageState` |
| `driver.manage().deleteAllCookies()` | Not needed between tests (fresh context); `context.clearCookies()` inside a test |
| `getCookie` / `getCookies` assertions | `await context.cookies()` |
| `executeScript('localStorage.setItem(…)')` | `page.addInitScript(…)` or `storageState` |
| API calls with `axios`/`fetch` to seed data | The `request` fixture: `await request.post('/api/x', { data })` |

## Structure

| selenium-webdriver suite | Playwright |
|---|---|
| Page object holding `driver` and `By` locators | Page object with a `Page` in the constructor and `Locator` fields from the app; keep method names that describe behavior |
| Methods returning `WebElement` | Methods returning `Locator`, or doing the action |
| Driver factory, `Builder`, `forBrowser('chrome')`, capabilities, `chrome.Options` (`--headless`, window size) | `projects` and `use` in `playwright.config.ts` |
| `usingServer('http://grid…')` (Selenium Grid), cloud providers | Playwright runs browsers locally or in CI. Ask the user how the new suite should run; note it in the plan |
| Mocha `describe`/`it`, `before`/`after`, `beforeEach`/`afterEach` | `test.describe`, `test`, `test.beforeAll`/`afterAll`, `test.beforeEach`/`afterEach` |
| Mocha `--retries`, `this.retries(n)` | `retries` in the config, only if the user agreed |
| `.mocharc` `spec` glob | `testDir` / `testMatch` for the new folder |
| `process.env.X` for URLs and credentials | Same names; URLs move to `baseURL` |

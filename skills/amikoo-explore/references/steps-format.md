# Steps file format

A steps file is JSON:

```json
{
  "url": "http://localhost:3000/login",
  "steps": [
    { "action": "fill", "label": "Email", "value": "$ENV:APP_USER" },
    { "action": "fill", "label": "Password", "value": "$ENV:APP_PASSWORD" },
    { "action": "click", "role": "button", "name": "Sign in" },
    { "action": "waitFor", "text": "Dashboard" }
  ]
}
```

`url` is opened first. Steps run in order; the run stops at the first failure.

## Locating an element

Each step that targets an element uses exactly one of these, in order of preference:

| Keys | Playwright call |
|---|---|
| `role` + optional `name` | `page.getByRole(role, { name })` |
| `label` | `page.getByLabel(label)` |
| `placeholder` | `page.getByPlaceholder(placeholder)` |
| `text` | `page.getByText(text)` |
| `testId` | `page.getByTestId(testId)` |
| `selector` | `page.locator(selector)` |

Add `"exact": true` to match a name, label or text exactly. Add `"nth": 0` when several elements match.

## Actions

| Action | Required keys | Notes |
|---|---|---|
| `goto` | `url` | Relative URLs resolve against the first `url`. |
| `click` | a locator | |
| `fill` | a locator, `value` | |
| `select` | a locator, `value` | For `<select>` elements. |
| `check` / `uncheck` | a locator | |
| `press` | `key`, optional locator | Without a locator, presses on the page (`"Enter"`, `"Escape"`). |
| `hover` | a locator | |
| `waitFor` | a locator | Waits until visible. |
| `expectUrl` | `contains` | Fails if the current URL does not contain the text. |
| `snapshot` | — | Extra snapshot without doing anything. |

Every step accepts `"timeout"` in milliseconds (default 10000).

## Secrets

A `value` of `"$ENV:NAME"` is read from the environment variable `NAME` at run time and is never written to the output. Its value is replaced with `***` wherever it appears in snapshot files, URLs and titles. Screenshots are not masked: password fields render as dots, but a username the app displays on screen will be visible. If the variable is not set, the step fails with a message naming it.

## Output

For each step `n`, the run folder gets `step-n.yaml` (accessibility snapshot) and `step-n.png`. `summary.json` repeats what was printed to stdout, plus page console errors and failed network requests.

Write steps JSON with a file-writing tool, not shell interpolation (echo or expandable here-strings). Preserve `$ENV:NAME` literally; PowerShell and Bash may expand it before the browser reads it.

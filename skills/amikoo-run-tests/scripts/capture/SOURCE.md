# Failure capture runtime (generated: do not edit)

Built from `capture/` at the root of this repo. Change the source there, then run
`npm run build` in `capture/` (CI fails if these files don't match the source). See
`capture/README.md`.

- `hook/register.cjs`: preloaded by `run.mjs` through `NODE_OPTIONS=--require`. In Playwright's
  processes only, it resolves `@playwright/test` to the project's own Playwright with the capture
  fixture added. Nothing is installed in the project and none of its files change.
- `dist/capture.cjs`: the capture. On a failed test it writes `dom_elements.json`,
  `failure_screenshot.png` (elements numbered), `failure_screenshot_plain.png` and `failure_info.json`
  to `<run folder>/capture/<test>-<test id>/`.
- `dist/reporter.cjs`: Playwright reporter that completes `failure_info.json` with the failing step's
  locator, action and location once the test ends.
- `dist/buildDomTree.js`: the script that reads the page's elements, run inside the browser.

Local only: nothing here makes a network request.

# Failure capture: source, build and tests

This folder is for developing the failure capture. The plugin ships the **built** files in
`skills/amikoo-run-tests/scripts/capture/`, so it needs no install and no build step. This folder
and its `node_modules` are never loaded by the plugin.

When a test fails during an `amikoo-run-tests` run, the capture writes:

| File | What it holds |
|---|---|
| `failure_info.json` | The failed action, its full locator, the error, the line that failed (the page object's line when the locator lives there), the page URL and title, console errors, failed requests |
| `dom_elements.json` | The page's interactive and nearby text elements: tag, text, identifying attributes, CSS path, position, `highlight_index` |
| `failure_screenshot.png` | The page with those elements boxed and numbered by `highlight_index` |
| `failure_screenshot_plain.png` | The same page without the boxes |

The capture writes them to `.amikoo/runs/<stamp>/capture/<test>-<test id>/`. Nothing is uploaded.

## Layout

```
src/                TypeScript: the capture fixture, the extractor, the reporter
  dom/buildDomTree.ts   runs in the browser and reads the page's elements
  capture.ts            what happens when a test fails (time budget, files, attachments)
  fixture.ts            withCapture(test): captures when the test function ends (see below)
  reporter.ts           completes failure_info.json with the failing step once the test ends
  helpers/              element extraction and failure analysis
hook/               plain CommonJS, shipped as is: the resolution hook run.mjs preloads
scripts/build.mjs   builds into skills/amikoo-run-tests/scripts/capture/ (--check: compare only)
e2e/                the compatibility matrix (see Tests)
```

## How it gets into a test run

1. `run.mjs` starts the project's own Playwright with `NODE_OPTIONS=--require <hook/register.cjs>`,
   `AMIKOO_CAPTURE=1` and `AMIKOO_CAPTURE_DIR=<run folder>/capture`. It also adds `dist/reporter.cjs`
   to the run's reporters.
2. The hook acts only in Playwright's processes, meaning the runner and its workers. It never acts
   in the `webServer`.
3. It registers a resolve hook. Node 22.15+ uses `module.registerHooks`. Older Node patches
   `Module._resolveFilename` and adds `module.register` with `hook/loader.mjs`.
4. When the project imports `@playwright/test` or `playwright/test`, it gets a generated wrapper:
   the project's own Playwright, with `test = withCapture(test)`. Every `test.extend()` built on it
   keeps the capture. Playwright itself gets the real module, so there is one Playwright.
   - **When:** as soon as the test function ends, before `afterEach` hooks and fixture teardown, so
     a cleanup that logs out, navigates away or closes the page doesn't change the capture. There
     is no public hook for that moment; the capture uses the private TestInfo callback Playwright's
     own screenshot-on-failure uses (its name changed in 1.57 and 1.59; `fixture.ts` handles all
     three). Where it isn't found (1.45.0), the capture runs in the `page` fixture's teardown.
   - **Which page:** the one the `page` fixture gave the test. A project whose own `page` doesn't
     use ours (built from `browser`, or a worker-scoped page) gets the newest open page instead.

`AMIKOO_CAPTURE_DEBUG=1` logs every redirect. `AMIKOO_CAPTURE_LEGACY_HOOKS=1` forces the older-Node
path.

## Develop

```bash
cd capture
npm install            # dev tools only: esbuild, TypeScript, Playwright for the types
# edit src/ or hook/
npm run build          # writes skills/amikoo-run-tests/scripts/capture/
npm run check          # typecheck + confirms the shipped files match the source (CI runs this)
```

Commit the source change **and** the rebuilt files under `skills/amikoo-run-tests/scripts/capture/`
together. Never edit the built files by hand: CI fails when they don't match `capture/`.

## Tests

The matrix runs a small suite through the plugin's real runner (`skills/amikoo-run-tests/scripts/run.mjs`).
The suite has a page object, a `test.extend` fixture file and plain imports. It runs against the demo
app in `e2e/app/` (one static page, no dependencies). 2 tests pass and 3 fail on purpose: a renamed
button, a changed error text and a missing tab.

```bash
npm run e2e:setup                                  # projects esm and cjs (Playwright 1.58.2)
node e2e/setup.mjs --pw 1.60.0 --suffix -pw160     # the same on another Playwright version
npm run e2e                                        # every project × hooks / legacy / control
node e2e/matrix.mjs --node20 <dir with Node 20>    # adds a run on Node 20
```

Projects are created in `e2e/projects/`, which is gitignored. With capture on, each failure must
have all of the following, and nothing synthetic:

- both screenshots
- `failure_info.json` with the failed locator
- `dom_elements.json` with elements, including the app's real `data-testid` values
- a trace

In addition:
- tests that pass have no capture;
- control runs (`--no-capture`) leave no capture of ours.

The **edge suite** (`e2e/edge/tests`, checked by `e2e/edge.mjs`) covers what the matrix doesn't: an
`afterEach` that navigates away, typed field values, a page closed before the failure, two failed
soft assertions, more elements than `dom_elements.json` holds, a project `page` built from
`browser`, tests generated in a loop, a failure without a page, `--no-capture`, the triage
script's latest-run lookup, tests with the same title in two files, a refused `--reporter`
after `--`, and two runs at once on one project. Each test runs in two Playwright projects.

```bash
node e2e/setup.mjs --edge                                  # project edge (Playwright 1.58.2)
node e2e/setup.mjs --edge --pw 1.60.0 --suffix -pw160      # the same on another Playwright version
node e2e/edge.mjs [--project edge-pw160]
```

Last full run, macOS:

| Project | Node | Hooks | Legacy | Control |
|---|---|---|---|---|
| esm, cjs (1.58.2) | 20.19.0, 20.20.2, 22.15.0, 22.17.0, 24.21.0, 26.9.0 | pass | pass | pass |
| esm-pw160, cjs-pw160 (1.60.0) | 22.17.0, 24.21.0 | pass | pass | pass |

Node 20 has no `module.registerHooks`, so its Hooks column runs the legacy path too. Run the
matrix with the Node you want to test (`<that node> e2e/matrix.mjs`): the runner and Playwright
inherit it. On 22.15 to 22.x, `context.conditions` reaches the resolve hook as a `Set`; on 24 it
is an array, so a 24-only run does not cover the hook.

## Release

The plugin is installed from this repo's git, so a release is whatever is committed and tagged.
For each release:

1. If `capture/` changed since the last release:
   - `npm run check`: typecheck, and confirm the built files are current.
   - Run the matrix. Use at least the default projects plus the newest Playwright, for example
     `node e2e/setup.mjs --pw <latest> --suffix -latest`. Add `--node20` if you can.
   - Update the table above.
2. Bump the version in all three manifests and `.claude-plugin/marketplace.json`, and add the
   `CHANGELOG.md` entry. `node scripts/validate.mjs` checks the versions match.
3. Merge to `main` and tag `v<version>`.

CI runs `node scripts/validate.mjs` and `npm run check` on every push. A Windows job also builds
the test projects and runs the matrix and the edge suite, then checks the scripts' paths and the
runner's check for unsnapshotted test edits (see `.github/workflows/validate.yml`).

## Limitations

- **Playwright < 1.41 in an ESM project:** Playwright restarts the run with its own
  `--experimental-loader`, and adding ours deadlocks. The hook detects it and skips, so the run works
  without a capture. CJS projects on 1.40 do capture.
- Yarn PnP (no `node_modules`) is not handled.
- A project `page` that doesn't use ours is captured from the newest open page, without its console
  messages and failed requests (those listeners live in our `page` fixture).
- Field values are kept as typed, except password fields (`type="password"`, or autocomplete `current-password`, `new-password` or `one-time-code`), which keep only their length: `[masked: 8 characters]`. A password shown as plain text with none of those autocomplete values isn't recognized. The capture is attached to the test results, so the project's HTML report and any reporter that uploads results get it. The code snippet in `failure_info.json` is the test's own source: a password written into the test shows there.
  `failure_info.json` also quotes the test source around the failing line.

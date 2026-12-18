# Classifications

Pick exactly one per failure. When two seem to fit, take the first that the evidence proves, in this order: env, flaky, spec-change, test-bug, app-bug, needs-decision.

Amikoo groups failures into **Product Defect** (the app is wrong) and **Test Defect** (the test is wrong). The last column maps each class to its Amikoo group.

| Class | Means | Evidence that proves it | Action | Amikoo group |
|---|---|---|---|---|
| `env` | The local environment failed: server didn't start, port taken, database, browser or dependency missing | `ECONNREFUSED` on localhost, `webServer` timeout, missing browser, migration error; several unrelated tests fail the same way | Change nothing; name the failing dependency | — |
| `flaky` | Inconsistent results across identical runs | Mixed pass/fail across `--repeat-each` | Change nothing; note the suspected cause (race, timing, shared data) | Test Defect, unless the app itself behaves inconsistently |
| `spec-change` | The expected behavior changed on purpose | The spec or contract changed in git after the test was written; cite the commit | Update expected values to the new spec | Test Defect |
| `test-bug` | The test is wrong | Outdated locator for an element that still exists, bad wait, broken setup or data, order dependence, syntax or type error, an assumption the spec doesn't support | Fix the test (selectors, waits, setup, data only) | Test Defect |
| `app-bug` | The app contradicts the spec, contract, or clearly malfunctions | The spec states the outcome and the page or response shows something else; or an unexpected error screen, crash, 5xx, or a deployed app that doesn't load | Change nothing; report it | Product Defect |
| `needs-decision` | The spec doesn't say who is right | The spec is silent or ambiguous on the asserted behavior | Change nothing; write the question | — |

Telling them apart:

- **Locator failures.** Look for the element in the page snapshot at failure. Present under another name or role → test-bug (update the locator). Absent, or replaced by an error message or blank page → app-bug or env, not test-bug. Never "fix" a locator to point at a different element than the test meant.
- **App not loading.** A local dev server that never started → env. A deployed environment (staging, preview) returning errors or a blank page → app-bug.
- **Unexpected error screen** the test didn't expect → app-bug, even if the assertion that failed was about something else.

Examples:

- A button renamed from "<old name>" to "<new name>", and the spec says "<old name>" → **app-bug**. The spec was updated to "<new name>" in a commit → **spec-change**, citing that commit. The spec never names the button → **needs-decision**, or **test-bug** if the test invented a name the spec doesn't support.
- Test expects 3 items, page shows 4 because an earlier test left data behind, and the test passes alone → **test-bug** (isolation).
- `toBeVisible` times out once in four runs → **flaky**.
- Snapshot at failure shows "Something went wrong" instead of the form → **app-bug**.

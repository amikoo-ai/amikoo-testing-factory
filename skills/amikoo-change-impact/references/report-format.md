# Impact report format

`.amikoo/impact/<stamp>/impact.md`, next to the script's `impact.json`. Copied to `qa/reports/impact-<branch or PR>.md` only when the user asks. Every `<placeholder>` is filled from the project and change being analysed.

```markdown
# Change impact: <branch or PR>

Change set: branch <branch> vs <base> (merge base <sha>), <n> commits + uncommitted work; <n> app files, <n> test files
Run: .amikoo/runs/<stamp>: <passed> passed, <failed> failed (<selected> tests selected of <total>)

**Risk: <high | medium | low>.** <What changed for users, in one sentence>; <what the run says about it>. <The biggest gap, if any.>

## What changed
| Behavior | Where | Visible | Risk |
|---|---|---|---|
| <a label, message or control as the user now sees it> | <file>:<line> | yes | low |
| <a new page or flow> | <page file>, <router file>:<line> | yes | medium (no test) |
| <a server rule: what an API client now gets> | <file>:<line> | no (API) | high |

## Needs attention
- **Failed, expected:** <describe › test title> (<spec file>:<line>): `<first error line>`. <What the app shows now> (<file>:<line>). Needs updating: fix it through triage, not by a direct edit.

## Gaps
| Changed behavior | Suggested Playwright test |
|---|---|
| <new page> | Open <route> with <data state>; assert <heading> and <the text or value the change introduced> |
| <server rule> | Call <METHOD /path> with <input at the boundary>; assert <status> and <field> |

## Tests run
| Test | Why selected | Result |
|---|---|---|
| <describe › test title> | <reason from impact.json, shortened> | failed (expected) |
| <describe › test title> | <reason> | passed |
| <describe › test title> | opens <route>, which renders changed code | passed; doesn't assert the changed behavior |

## Not analysed
- <style file>: style change; functional tests don't cover it.
- Unit and API tests are out of scope.
```

Rules:

- The risk line comes first and is a judgment from the evidence: **high** when a likely or confirmed regression touches data, money or access, or `runAll` fired and tests failed; **medium** when tests need updating or a user-visible change has no test; **low** when every changed behavior is covered by a passing test.
- Totals come from the run summary only. If nothing was run, say so and why.
- "Needs attention" lists every failed test with its first error line, and every test predicted to break that wasn't run.
- A passing test that doesn't assert the changed behavior is not coverage: say so in "Tests run" and list the behavior under "Gaps".
- When `runAll` fired, say why at the top, before the totals.
- Evidence paths point into `.amikoo/`, which is gitignored. Quote error lines so a copy under `qa/reports/` still makes sense on its own.

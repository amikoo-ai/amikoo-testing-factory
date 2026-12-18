# Audit report format

`qa/reports/test-audit.md` (or `test-audit-<scope>.md`). Written for the team and for engineering leadership: the first section must make sense without reading any code.

```markdown
# Test audit: web app e2e

Scope: `tests/`, `e2e/` (and the page objects and helpers they import)   Revision: 3f2a91c   Date: 2026-12-10
Scanned: 23 files (19 test files, 4 support files), 40 tests, 66 assertions; config `playwright.config.ts`
Run evidence: .amikoo/runs/2026-12-09T18-02-11-118Z/report.json (started 2026-12-09 18:02, 1 day old)

## What it means
- **36 of 40 tests genuinely verify the behavior they cover; 2 do weakly, and 2 can't fail**: they assert nothing (`tests/auth/login.spec.ts:5`, `tests/profile/avatar.spec.ts:13`).
- **Failures can hide**: the config retries twice in CI, and in the last run 3 tests failed and then passed on a retry, so the run looked green.
- **62 fixed waits** written in the tests add up to 95 s of waiting in a full run (more when a helper that waits is called by many tests), and make results depend on machine speed.
- **5 XPath selectors** in the shared login page object break whenever the login page's layout changes, which fails every test that logs in.
- No hard-coded credentials, focused tests or swallowed assertion failures found.

| Tests | Count |
|---|---|
| Verified | 36 |
| Weakly verified | 2 |
| Not verified | 2 |
| Skipped | 0 |

| Severity | Findings |
|---|---|
| High | 2 |
| Medium | 69 |
| Low | 105 |
| Accepted (silenced in code) | 0 |

## Fix first
1. Add the missing assertions to the 2 tests above: each should check the outcome it's named for.
2. Replace the fixed waits in `tests/boards/` (51 of 62) with waits for the condition. Most follow the same click-then-wait pattern, so one helper fixes them.
3. Rewrite the 5 XPath locators in `tests/pages/LoginPage.ts` as role and label locators.

## Findings by rule

### no-assertions (high, 2)
| Location | Test | Note |
|---|---|---|
| tests/auth/login.spec.ts:5 | signs in with valid credentials | the only assertion is commented out |
| tests/profile/avatar.spec.ts:13 | uploads an avatar | only logs the upload response |

### passed-on-retry (medium, 3, from the run)
| Location | Test | Run |
|---|---|---|
| tests/boards/move-card.spec.ts:44 | moves a card between columns | chromium: failed 1×, passed on retry 1 |
| … | | |

### fixed-wait (medium, 62; 95 s)
| Location | Test | Code |
|---|---|---|
| tests/boards/create-board.spec.ts:102 | creates a board | `await page.waitForTimeout(2 * 1000);` |
| … | | |

### Low findings
| Rule | Count | Top files |
|---|---|---|
| positional-locator | 68 | tests/helpers/table.ts (12), tests/pages/LoginPage.ts (9) |
| css-selector | 32 | tests/todos/todos.spec.ts (14) |
| hardcoded-url | 5 | tests/todos/todos.spec.ts (3), tests/smoke.spec.ts (2) |

## Compared with last time
| Rule | 2026-11-12 | Now |
|---|---|---|
| fixed-wait | 80 | 62 |

## Not counted
- `presence-only` at tests/menu.spec.ts:40: `expectMenuOpen()` asserts the menu items through a helper defined in a fixtures package outside the scan.

## Not checked
Coverage gaps (see the `amikoo-coverage` skill), CI configuration (retries, workers, sharding), run history and flakiness rates, and whether tests match the spec.
```

Rules:

- Numbers come from the scan, minus the false positives listed under **Not counted**. Never estimate or round.
- "What it means" states consequences in plain language: what can go wrong, how often, and what it costs. No rule ids there. Start with the verification line.
- Group findings by category in this order: weak assertions, masked failures, anti-patterns.
- With run evidence, give the report's path and age. Without it, say the run wasn't checked.
- List every high and medium finding with its location. When a rule has more than 20 medium findings, list 20 and give the count of the rest by file.
- Quote code lines only when they help; never quote a line that contains a credential.
- Paths are repo-relative. `.amikoo/audit/` is gitignored, so the report must stand on its own.

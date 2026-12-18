# TEST_COVERAGE_MAP.md format

Every `<placeholder>` is filled from the project being mapped.

```markdown
# Test coverage map

Scope: <whole app | module | feature>   Revision: <git short sha>   Date: <date>
Runtime results: <run folder and totals, or "not run">

## <module or feature> — <its app code paths>

| Behavior or acceptance criterion | Test and assertion evidence | Level | Status | Suggested test |
|---|---|---|---|---|
| AC1: <behavior> | <API test file> › "<test title>" — asserts <status> and <body fields> | integration | evidenced | — |
| AC1: <behavior as the user sees it> | <spec file> › "<test title>" — asserts <what the page shows> | e2e | evidenced | — |
| AC2: <validation rule> | <unit test file> — API mocked; asserts error text only | unit | partial | api: <invalid input> → 400 with the spec's message |
| <a state no AC names, such as an empty list> | none found in <folders searched> | — | missing | e2e: <state> shows "<text from the spec or the UI>" |
| AC4: <behavior> | <spec file> › "<test title>" — `test.skip` | e2e | skipped | unskip once <the blocking task> is done |

### Gaps by priority
1. AC2 at the API level — <what can go wrong today>. Assert <status> and the spec's message.
2. …
```

## Statuses

| Status | Use when |
|---|---|
| `evidenced` | A test asserts this behavior at a meaningful level |
| `partial` | Asserted, but with a mocked boundary or only some cases (happy path only, one of several states) |
| `missing` | You searched the relevant test locations and found no assertion |
| `skipped` | The only test for it is skipped or fixme |
| `unverified` | The code or test evidence is not enough to decide |

Suggest a level only where it verifies a meaningful behavior or boundary. Order gaps by impact on users and data, not by count.

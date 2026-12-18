# Test plan format

`qa/plans/<feature>.md`. Every `<placeholder>` is filled from the spec and the app being planned:

```markdown
# Test plan: <feature>

Source: specs/<feature>.md (or: user story, confirmed by <user> on <date> / exploration of <url> on <date>)
Contract: <contract file> (if any)

| AC | Test case | Level | Data needed | Selectors (e2e) | Notes |
|---|---|---|---|---|---|
| AC1 | <outcome of the happy path> | api | <records it creates> | — | <METHOD /path> → <status> |
| AC1 | <what the user sees after it> | e2e | <records it creates> | textbox "<label>", button "<name>", list "<name>" | |
| AC2 | rejects <invalid input> | api | none | — | 400 + error message from spec |
| AC2 | shows the <field> error inline | e2e | none | textbox "<label>", alert | message text from spec |

## Blocked

- AC5: <what the spec leaves open, quoted> — question added to qa/blocked.md.
```

Rules:

- One row per test case. An AC usually has several rows (happy path, edge cases, UI states).
- **Level**: `unit`, `api` or `e2e`.
- **Test case** becomes the test name as written, with no AC prefix (`rejects <invalid input>`, not `AC2: rejects <invalid input>`). This row is what links the test to its criterion.
- **Selectors** are `role "accessible name"` pairs, or `label "..."`, or `testId "..."`. Leave `—` for non-UI cases.
- **Data needed** says what each test must create for itself. Tests never rely on data from another test.

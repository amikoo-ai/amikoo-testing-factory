# Skills and agents

Ask your agent in plain language; it picks the skill that fits. Each agent runs one skill in its own context, so browser snapshots, logs and test output don't fill your main conversation. In a tool that doesn't load agents, your agent runs the same skill directly.

| I want to… | Ask, for example | Skill (agent) | What you get |
|---|---|---|---|
| Get a project ready | "Set up Amikoo in this project" | `amikoo-setup` | Node, Playwright and browsers checked; your test scripts, runners and Playwright configs detected |
| See what an app does | "Explore the app at http://localhost:3000" | `amikoo-explore` (explorer) | Pages, flows and findings, with reusable steps files |
| Understand the code | "Map this repo for QA" | `amikoo-repo-map`, `amikoo-fe-map` (repo mapper, frontend mapper) | `REPO_MAP.md`, and `FE_MAP.md` for frontends |
| Find untested behavior | "Which checkout behaviors have no test?" | `amikoo-coverage` (coverage auditor) | `TEST_COVERAGE_MAP.md`, linking tests to behaviors by their assertions |
| Plan tests | "Plan tests for specs/checkout.md" | `amikoo-test-plan` (test designer) | A test plan from a spec, a user story or an exploration |
| Write tests | "Write the tests in the checkout plan" | `amikoo-write-tests` (test designer) | Playwright e2e tests, and API or unit tests in your runner |
| Run tests | "Run the e2e suite" | `amikoo-run-tests` | A short summary, and a capture of the page for each failure |
| Fix failing tests | "Fix the failing tests" | `amikoo-triage` (test fixer) | Test bugs repaired, every assertion checked, every failure classified with evidence |
| Report bugs | "Write up the failures" | `amikoo-failure-report` (failure reporter) | A failure report and one bug file per app bug |
| Test a change | "What should I test for this PR?" | `amikoo-change-impact` (impact analyzer) | The tests that cover the change, run; tests likely to break; changed behavior with no test |
| Check a test suite's health | "Audit our tests for weak assertions" | `amikoo-test-audit` (test auditor) | How many tests really verify something, and what to fix first |
| Move to Playwright | "Migrate our Cypress tests to Playwright" | `amikoo-migrate-tests` (test migrator) | A Playwright suite, batch by batch, with a test-by-test parity check |
| Do all of it | "QA the checkout feature end to end" | `amikoo-qa` | The whole pipeline, stopping where a person needs to decide |

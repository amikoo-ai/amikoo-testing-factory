<p align="center">
  <img src=".claude-plugin/icon.png" alt="Amikoo" width="96">
</p>

<h1 align="center">Amikoo</h1>

<p align="center">
  <strong>An open-source testing factory: QA agents that explore your app and write, run, and fix end-to-end Playwright tests.</strong><br>
  Built by QA engineers. Designed for developers and SDETs.
</p>

<p align="center">
  Free and open source · Standard Playwright · Your tests stay in your repo
</p>

<p align="center">
  <a href="https://github.com/amikoo-ai/amikoo-testing-factory/actions/workflows/validate.yml"><img src="https://github.com/amikoo-ai/amikoo-testing-factory/actions/workflows/validate.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue.svg" alt="License: Apache 2.0"></a>
</p>

**Your agent opened the PR. Does it actually work?** Amikoo agents write, run and repair Playwright tests in your repo, right inside the coding agent you already use: **Claude Code**, **Cursor** or **Codex**. They explore your web app in a real browser, plan tests from your acceptance criteria, and work out why each test failed: they repair tests that broke because the app changed, and report real bugs with evidence. They never weaken an assertion to make a test pass, and they stop to ask when a person needs to decide.

Amikoo agents are built for developers who want to know that the code they just shipped actually works, and for SDETs who want to build meaningful coverage faster and spend less time maintaining tests. Everything runs on your machine, with your project's own Playwright and standard Playwright tests that stay in your repository. No account, no trial, no telemetry.

<!-- Demo: a short GIF or video of Amikoo exploring an app, writing a test, or triaging a failure goes here. -->

## Quick start

**1. Install** in Claude Code:

```
/plugin marketplace add amikoo-ai/amikoo-testing-factory
/plugin install amikoo@amikoo-ai
```

In **Cursor**, install from the Cursor plugin marketplace, or point Cursor at this repository. In **Codex**, install from this repository with Codex's plugin command. See [docs/HOSTS.md](docs/HOSTS.md). Any other tool that reads [Agent Skills](https://agentskills.io): copy the folders under `skills/` into its skills directory.

**2. Ask your agent**, in plain language, from your project's root:

- "Set up Amikoo in this project."
- "Explore http://localhost:3000 and identify unexpected behavior."
- "Write end-to-end tests for the new checkout feature, from specs/checkout.md."
- "Investigate the failing tests and tell me which ones are real product defects."
- "Review my app and regression suite. What important scenarios are missing?"
- "What should I test for this pull request?"

The first run checks Node, Playwright and the browsers, and offers to install what's missing.

## The Software QA Factory

| Capability | What it does | Skills |
|---|---|---|
| **Test creation** | Writes the tests a new feature needs, from your specs. | `amikoo-test-plan`, `amikoo-write-tests` |
| **Exploratory testing** | Clicks through your running app like a first-time customer. | `amikoo-explore` |
| **Failure analysis** | Works out why each test failed: real bug, outdated test or flaky. | `amikoo-triage`, `amikoo-failure-report` |
| **Test maintenance** | Updates tests your app broke on purpose, then reruns them. | `amikoo-triage`, `amikoo-change-impact` |
| **Coverage gaps** | Lists the untested behavior, ranked by risk. | `amikoo-coverage` |

Other skills get a project ready (`amikoo-setup`), map your repo and frontend (`amikoo-repo-map`, `amikoo-fe-map`), run tests with a capture of each failure (`amikoo-run-tests`), audit a test suite (`amikoo-test-audit`) and migrate Cypress or Selenium suites to Playwright (`amikoo-migrate-tests`). `amikoo-qa` runs the whole pipeline for a feature. Every skill and agent, with an example request and what you get: [docs/SKILLS.md](docs/SKILLS.md).

## Why Amikoo

**Your coding agent can write tests. Amikoo knows how to test.**

Software testing is more than generating scripts. It's knowing what to test, finding unexpected behavior, investigating failures, maintaining coverage, and knowing what remains unverified. Amikoo automates the testing process, not just the tests:

- **Knows what to test.** Maps the flows your users take and ranks what isn't tested yet by risk, so coverage goes where it matters. Tests are planned from your acceptance criteria, and coverage is measured by the assertion that proves each behavior, not by file names or test counts. When the spec doesn't say what's right, Amikoo asks instead of guessing.
- **Explores like a customer.** Clicks through your running app in a real browser and finds what no script was written for. It asks before anything irreversible, like placing an order, and uses only the accounts you give it.
- **Brings evidence, not just green checks.** Every failure comes back with the cause, a screenshot of the moment it broke and steps you can replay. A failed test is rerun alone and repeated before it's classified: test bug, spec change, app bug, flaky, environment, or a question for you. The suite is reported as passing only from a full run after the repairs.
- **Never games the result.** Fixes the test, never your app's code, and never loosens a check, skips a test or adds retries to make it pass. An assertion check compares every assertion and locator before and after a repair, test by test, and a repair that weakens one is undone. Real bugs become bug reports, not "fixed" tests.

## How it works

- **Skills hold the procedures.** Each skill in `skills/` is a step-by-step procedure in the [Agent Skills](https://agentskills.io) format. Your agent picks the skill that fits what you asked.
- **Agents keep your conversation clean.** Each agent in `agents/` runs one skill in its own context, so browser snapshots, logs and test output don't fill your main conversation. In a tool that doesn't load agents, your agent runs the same skill directly.
- **A real browser, from your project.** Scripts use the Playwright installed in your project, with your Playwright config as it is. New tests follow your existing tests' patterns.
- **It runs when you ask.** Agents work in your coding tool, on request. Installing the plugin doesn't add CI jobs or run anything on its own.
- **The page at the moment of failure.** When a test fails, the runner records the page's elements and a numbered screenshot, so a broken locator can be fixed from what the page actually showed.

## What it writes in your project

| Path | Contents | Commit it? |
|---|---|---|
| `qa/REPO_MAP.md`, `qa/FE_MAP.md`, `qa/TEST_COVERAGE_MAP.md` | Repo, frontend and coverage maps | Yes |
| `qa/plans/<feature>.md` | Test plans | Yes |
| `qa/reports/<feature>-triage.md`, `<feature>-report.md` | Triage and failure reports | Yes |
| `qa/migration/<suite>-plan.md`, `qa/reports/<suite>-migration.md` | Migration plan (progress) and parity report | Yes |
| `qa/reports/test-audit.md` | Test suite audit: anti-patterns and weak assertions | Yes |
| `qa/bugs/`, `qa/blocked.md` | Bug files and open questions (unless your repo has its own tasks folder) | Yes |
| `.amikoo/` (`runs/`, `explore/`, `flows/`, `impact/`, `audit/`, `migration/`, `repairs/`) | Test runs (Playwright reports, traces, failure captures), exploration snapshots and screenshots, steps files, change impact, audit and migration details, assertion-check snapshots | No (gitignored) |

## Requirements

- Node 20+
- Playwright 1.49+ in the project you're testing (`npm i -D @playwright/test`)
- Browser binaries (`npx playwright install chromium`, or let `amikoo-setup` do it)

## Permissions

The agents run shell commands that launch a browser and open URLs:

- **Codex** runs sandboxed with network off by default — allow network access for the session, or the browser can't reach your app.
- **Claude Code** and **Cursor** ask before running commands — approve `node .../browser.mjs`, `node .../setup.mjs` and `node .../run.mjs`.

Output (snapshots, screenshots, steps files) goes to `.amikoo/` in your project, which setup adds to `.gitignore`, along with the runner's temporary config (`.amikoo-run-*.config.ts`).

## Privacy and data

Your code, tests and results stay with you: no account, no telemetry, and the plugin sends no data to Amikoo or anyone else. There's nothing extra to install in your project.

- **Network.** The plugin goes online only for what you ask it to do:
  - the browser opens the app URLs you give it;
  - `amikoo-setup` installs Playwright with your package manager, and downloads browser builds with your project's own Playwright, each only after you agree;
  - `amikoo-change-impact` reads a pull request through your `gh` CLI when you ask it to analyze one, and checks it out (`gh pr checkout`) only after you agree;
  - `amikoo-failure-report` opens issues in your tracker only when you ask, with the tools you have connected, and confirms each one with you.
- **Failure capture.** When a test fails, `amikoo-run-tests` records the page at that moment: its elements (with text and identifying attributes), a screenshot with those elements numbered, and the failed action, locator, console errors and failed requests. `amikoo-triage` repairs tests from it. Field values are kept as typed, except password fields, which keep only their length. The capture is also attached to the test results, so it appears in your Playwright report and in any reporter that uploads results. Playwright's own traces, which runs keep for each failed test, are attached too and record every value a test types, passwords included. It works by preloading a script into Playwright's processes for that run only; your tests, config and dependencies don't change.
- **Temporary files.** A test run that keeps your reporters (the default) writes `.amikoo-run-<pid>.config.ts` next to your Playwright config, a small config that imports yours and adds the plugin's JSON reporter; it is deleted when the run ends. The capture's generated wrapper modules go to an `amikoo-capture-wrappers` folder in your system's temp directory.
- **Your test reporters.** Amikoo runs your tests using your existing Playwright configuration, including its reporters. If your project is configured to send test results to an external service, runs started by Amikoo will also be reported there. Amikoo itself sends nothing. To keep results from being sent to that service, just ask, for example: "Run the tests without uploading the results."

## Credentials

Never put passwords in steps files. Use `"value": "$ENV:APP_PASSWORD"` and set the variable in your shell. The browser script resolves it at run time. Write steps JSON using a file-writing tool, not shell echo or expandable here-strings, so `$ENV:APP_PASSWORD` stays literal. Set the variable before launching the host (Git Bash: `export APP_PASSWORD=...`; PowerShell: `$env:APP_PASSWORD = ...`, using your approved secret source). Screenshots and application logs may contain sensitive data; review artifacts before sharing.

## FAQ

**Is it free? Is it a trial?** Amikoo agents are free and open source under the Apache License 2.0. There's no trial, no account and no credit card.

**Do I pay for AI usage?** The agents run inside your coding tool, so their requests use your tool's model like any other request, under your existing plan or API usage.

**Do I need the Amikoo Platform?** No. Amikoo agents work on their own. [Amikoo Platform](https://amikoo.ai/platform) is a separate offering for QA that runs on its own: cloud runs, Workers and a shared view for the team.

**Do I need an existing Playwright suite?** No. Amikoo can start from scratch: it needs Playwright in your project, and setup offers to add it. It also works with an existing suite: repair it, audit it, find coverage gaps, or migrate a Cypress or Selenium suite to Playwright.

**Can I trust the tests it writes?** They use user-facing locators (role, label, test id) and web-first assertions, with no fixed waits, and each test is linked to an acceptance criterion through the plan. Repairs go through the assertion check described above.

**What happens to my code?** It stays on your machine. See [Privacy and data](#privacy-and-data) for what goes online and when.

**Can I inspect or change it?** Yes. Everything is in this repository, under the Apache License 2.0. See [Contributing](#contributing).

## Community and support

- **Bugs:** [GitHub issues](https://github.com/amikoo-ai/amikoo-testing-factory/issues/new/choose). The bug report form asks for your tool, OS, versions and the skill involved.
- **Questions and ideas:** [Discussions](https://github.com/amikoo-ai/amikoo-testing-factory/discussions)
- **Security problems:** report them privately, as described in [SECURITY.md](SECURITY.md)
- **Every skill and agent:** [docs/SKILLS.md](docs/SKILLS.md), with an example request for each
- **What changed:** [CHANGELOG.md](CHANGELOG.md)
- **Support in each tool:** [docs/HOSTS.md](docs/HOSTS.md)
- **Amikoo:** [amikoo.ai](https://amikoo.ai)

## Contributing

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) to get started, and the [Code of Conduct](CODE_OF_CONDUCT.md). The conventions for skills, agents and scripts are in [AGENTS.md](AGENTS.md), which AI coding agents working on this repo also follow.

| Path | What it is |
|---|---|
| `skills/` | Procedures the coding agent follows ([Agent Skills](https://agentskills.io) format) |
| `agents/` | Subagents that run a skill in their own context |
| `capture/` | Source, build and tests of the failure capture; the built files are in `skills/amikoo-run-tests/scripts/capture/` ([capture/README.md](capture/README.md)) |
| `.claude-plugin/`, `.cursor-plugin/`, `.codex-plugin/` | Manifests for Claude Code (with the marketplace file), Cursor and Codex |

Before you open a pull request:

```
node scripts/validate.mjs                # checks manifests, skills and agents
cd capture && npm ci && npm run check    # failure capture: typecheck, built files match the source
```

CI runs both on every push, and runs the failure capture and the scripts on Windows. Changing the failure capture and releasing it: [capture/README.md](capture/README.md). Bump the version in **all three** manifests and `marketplace.json` together; validation fails if they differ.

## License

Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution.

The failure capture's page walker (`buildDomTree`) and DOM service are adapted from [browser-use](https://github.com/browser-use/browser-use), under the MIT License; its copyright and license text are in [NOTICE](NOTICE).

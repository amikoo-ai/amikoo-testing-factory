---
name: amikoo-setup
description: Check and prepare a project for Amikoo — Node version, Playwright, browser binaries, and the .amikoo/ output folder. Use before any other Amikoo skill or agent runs for the first time in a repo, or when a browser fails to launch, Playwright is missing, or a run complains about missing browsers.
---

When substituting script or file paths in shell commands, use forward slashes on Windows and quote each path argument.

# Amikoo setup

Run this once per repository, and again whenever a browser-based Amikoo step fails to start.

## 1. Check the environment

From the root of the user's project, run:

```bash
node "<this skill's directory>/scripts/setup.mjs"
```

It prints one JSON object:

- `node.ok` — Node 20 or newer is available
- `playwright.found` / `playwright.version` — whether `playwright` or `@playwright/test` resolves from this project
- `project` — what the other skills use instead of guessing: `packageManager`, `workspaces`, test/dev `scripts`, test `runners` found in any package.json, and `playwrightConfigs` (path, `testDir`, `baseURL`, whether it has a `webServer`). `baseURL` is `null` when the config sets it from a variable; read the config file then.
- `project.specs` — where expected behavior is written down: `dirs` and `files` of spec, requirement and story documents and `.feature` files, `contracts` (OpenAPI, GraphQL, proto), and existing `qa/plans/`. Triage and planning search these before deciding there is no spec.
- `outputDir` — the `.amikoo/` folder it created, and whether it was added to `.gitignore` (with the runner's temporary config, `.amikoo-run-*.config.ts`). Inside a git repository it uses the `.gitignore` in this folder, so a package in a monorepo is covered too. `gitignored: false` means the folder isn't in a git repository.
- `next` — the actions still needed, in order

The script never installs npm packages on its own.

## 2. Act on `next`

- **Playwright missing:** ask the user before changing their dependencies. If they agree, run the install command for their package manager (`npm i -D @playwright/test`, `pnpm add -D @playwright/test`, `yarn add -D @playwright/test`), then run the setup script again.
- **Browsers missing:** ask the user first: it downloads browser builds (a few hundred MB for Chromium) from Playwright's servers. If they agree, run `node "<this skill's directory>/scripts/setup.mjs" --install-browsers` (Chromium only). Add `--browsers chromium,firefox,webkit` when the user wants all three.
- **Node too old:** stop and tell the user Node 20+ is required.

## 3. Local only

Everything this plugin does stays on this machine, with nothing extra to install: the `amikoo-run-tests` runner records a failure capture (the page's elements and a numbered screenshot at the moment a test fails) on its own, without changing the project.

## 4. Sandboxed tools

Codex runs commands in a sandbox with network off by default, and Cursor and Claude Code ask before running shell commands. Launching a browser and opening a URL needs both process and network access. If a step is blocked, tell the user which permission is needed instead of retrying.

## Done when

`next` is an empty list. Report the Playwright version and the output folder in one line.

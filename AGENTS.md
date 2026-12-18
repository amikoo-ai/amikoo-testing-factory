# Working on the Amikoo plugin

This repo is a plugin for several AI coding tools (Claude Code, Cursor, Codex). Keep it portable.

- **Logic goes in skills.** `skills/<name>/SKILL.md` follows the Agent Skills format: front matter with `name` (kebab-case, equal to the folder name) and `description` (what it does and when to use it — this decides whether the skill triggers). Keep SKILL.md under 500 lines; put detail in `references/` and code in `scripts/`.
- **Agents are thin.** `agents/<name>.md` names the skill to follow plus a few rules. No procedures in agent files.
  - A subagent does not see plugin skills by itself. List the skill(s) it follows under `skills:` in the front matter (preloaded at startup), keep `Skill` in `tools:` so it can load the other skills a procedure names, and state the preloaded skill's directory as `${CLAUDE_PLUGIN_ROOT}/skills/<name>/` in the body: a preloaded skill is not told its base directory, so `references/` and `<this skill's directory>` would not resolve.
- **Scripts are Node ESM, no dependencies.** They run from the user's project root and resolve Playwright from that project with `createRequire(path.join(process.cwd(), 'package.json'))`. Never add `node_modules` to this repo.
  - Exception: `skills/amikoo-run-tests/scripts/capture/` is the failure capture, **built** from `capture/` (TypeScript, with its own dev-only `package.json`; CommonJS output so Node can preload it). Never edit the built files: change `capture/src` or `capture/hook`, run `npm run build` in `capture/`, and commit both. CI fails when they differ. See `capture/README.md`.
- **Local only.** The plugin's own code never sends data to Amikoo's or anyone's services. Test runs use the project's Playwright config as it is, so the project's own reporters behave as in its regular runs.
- **Scripts print one JSON object to stdout** and write bulky output (snapshots, screenshots, test runs) under `.amikoo/` in the user's project, which is gitignored.
- **Durable results go under `qa/`** in the user's project (plans, repo and coverage maps, triage, reports, bugs) so teams can commit and review them. Skills update an existing root-level `REPO_MAP.md` or `TEST_COVERAGE_MAP.md` in place.
- **No secrets in files.** Credentials come from environment variables (`$ENV:NAME` in steps files).
- **No hooks, `bin/` or `commands/`.** They don't carry across tools. MCP is planned later.
- **Versions move together.** All three manifests and `marketplace.json` share one version; `node scripts/validate.mjs` enforces it.

Add a skill: copy `docs/templates/skill/` to `skills/amikoo-<name>/`, fill it in, run `node scripts/validate.mjs`.
Add an agent: copy `docs/templates/agent.md` to `agents/amikoo-<name>.md`.

# Contributing to Amikoo

Thanks for helping make Amikoo better. Bug reports, ideas, fixes, new skills and improvements to the docs are all welcome.

By taking part, you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Ways to help

- **Report a bug.** [Open an issue](https://github.com/amikoo-ai/amikoo-testing-factory/issues/new/choose) with the bug report form. It asks for your tool (Claude Code, Cursor or Codex), OS, Node and Playwright versions, and the skill involved.
- **Suggest an idea, or ask a question.** Use [Discussions](https://github.com/amikoo-ai/amikoo-testing-factory/discussions), or the feature request form for a concrete proposal.
- **Report a security problem privately.** Don't open a public issue: see [SECURITY.md](SECURITY.md).
- **Send a pull request.** For anything larger than a small fix, open an issue first so we can agree on the approach before you write the code.

## Set up

You need Node 20 or newer and git.

```
git clone https://github.com/amikoo-ai/amikoo-testing-factory.git
cd amikoo-testing-factory
node scripts/validate.mjs      # checks manifests, skills and agents
```

The plugin itself has no dependencies to install. Only the failure capture, in `capture/`, has a dev-only `package.json`:

```
cd capture && npm ci && npm run check   # typecheck, and confirm the built files match the source
```

To try your changes, install the plugin from your clone in your coding tool, and run its skills on a sample app that has Playwright installed.

## How the repo is organized

| Path | What it is |
|---|---|
| `skills/` | The procedures, one folder per skill, in the [Agent Skills](https://agentskills.io) format |
| `agents/` | Subagents, each running one skill in its own context |
| `capture/` | Source, build and tests of the failure capture; the built files are in `skills/amikoo-run-tests/scripts/capture/` |
| `.claude-plugin/`, `.cursor-plugin/`, `.codex-plugin/` | Manifests for Claude Code (with the marketplace file), Cursor and Codex |
| `scripts/validate.mjs` | Checks the layout, manifests, skills and agents |
| `docs/` | Host support, the skill list, and templates for new skills and agents |

## Conventions

The full conventions are in [AGENTS.md](AGENTS.md). AI coding agents working on this repo follow it too. The essentials:

- **Logic goes in skills.** A `SKILL.md` has front matter with a `name` equal to its folder and a `description` that says what it does and when to use it. Keep it under 500 lines; put detail in `references/` and code in `scripts/`.
- **Agents are thin.** An agent file names the skill it follows and adds a few rules. No procedures in agent files.
- **Scripts are Node ESM with no dependencies.** They run from the user's project root, use the user's own Playwright, print one JSON object to stdout, and write bulky output under `.amikoo/`.
- **Local only.** The plugin's code never sends data to Amikoo or anyone else.
- **No secrets in files.** Credentials come from environment variables.
- **Portable across tools.** No hooks, `bin/` or `commands/`: they don't carry across Claude Code, Cursor and Codex.

To add a skill, copy `docs/templates/skill/` to `skills/amikoo-<name>/`. To add an agent, copy `docs/templates/agent.md` to `agents/amikoo-<name>.md`. Then run `node scripts/validate.mjs`, and add the skill to `docs/SKILLS.md` and the README.

## Changing the failure capture

The capture is TypeScript in `capture/`, built to `skills/amikoo-run-tests/scripts/capture/`. Never edit the built files:

1. Change `capture/src` or `capture/hook`.
2. Run `npm run build` in `capture/`, and commit the source and the built files together. CI fails when they differ.
3. Run the compatibility matrix and the edge suite: `npm run e2e:setup`, `npm run e2e`, then `node e2e/setup.mjs --edge` and `node e2e/edge.mjs`.

Details, and how to test other Playwright and Node versions: [capture/README.md](capture/README.md).

## Pull requests

- Keep each pull request to one change, and explain what it changes and why.
- Run `node scripts/validate.mjs`, and `npm run check` in `capture/` if you changed the capture.
- Update the docs your change affects (the skill's own files, the README, `docs/SKILLS.md`), and add a line to `CHANGELOG.md` for anything a user would notice.
- Don't bump the version: maintainers do that when they release. All three manifests and `marketplace.json` move together.
- CI runs the checks on Linux, macOS and Windows, and must pass before a pull request can be merged.

## License

Amikoo is licensed under the [Apache License 2.0](LICENSE). By contributing, you agree that your contributions are licensed under the same license.

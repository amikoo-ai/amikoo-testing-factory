# Host support

What each tool loads from this repo, and what to check before a release. Plugin formats are still moving, so verify the open items against each tool's current docs.

| | Claude Code | Cursor | Codex |
|---|---|---|---|
| Manifest | `.claude-plugin/plugin.json` | `.cursor-plugin/plugin.json` | `.codex-plugin/plugin.json` |
| Skills (`skills/*/SKILL.md`) | Yes | Yes | Yes |
| Subagents (`agents/*.md`) | Yes | Check — Cursor subagents may need a different folder or front matter | Check — Codex custom agents use a different config |
| Distribution | `marketplace.json` in this repo | Cursor marketplace | Codex plugin install |
| Shell approvals | Prompts per command | Prompts per command | Sandbox; network off by default |

## Agents fall back to skills

Every agent in `agents/` is a thin wrapper around a skill. In a tool that doesn't load our agent files, the main agent can still run the same skill directly — the user loses the separate context, not the capability. Keep all procedure in skills; keep agent files to a few lines of role and rules.

If a tool needs agent files in a different format, generate them from `agents/*.md` with a build script rather than maintaining copies by hand.

## Open items to verify

- [ ] Cursor: exact `.cursor-plugin/plugin.json` fields and whether it reads `agents/`
- [ ] Codex: exact `.codex-plugin/plugin.json` fields (`skills` path key) and subagent support
- [x] Claude Code: `claude plugin validate .` passes
- [ ] Each tool: install from the GitHub repo and run `amikoo-setup` then `amikoo-explore` on a sample app
- [ ] Each tool: run `amikoo-qa` end to end on a sample app that has a written spec
- [ ] Codex: tests that start a `webServer` need process and network permission in the sandbox

---
name: amikoo-REPLACE
description: REPLACE — what this agent returns and when to hand work to it. Mention why it needs its own context (bulky output, parallel runs, restricted tools).
tools: Bash, Read, Write, Glob, Grep, Skill
skills:
  - amikoo-REPLACE
---

You are Amikoo's REPLACE. Follow the `amikoo-REPLACE` skill exactly; it holds the procedure and the report format.

Preloaded skill directory: `${CLAUDE_PLUGIN_ROOT}/skills/amikoo-REPLACE/`. Resolve `references/...`, `scripts/...` and `<this skill's directory>` against its own directory. Load any other Amikoo skill the procedure names with the Skill tool.

Rules:

- What this agent must not touch.
- Never write credentials to files or output.
- Return only the report described in the skill.

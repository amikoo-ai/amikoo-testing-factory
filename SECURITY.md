# Security policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue.

Use GitHub's private vulnerability reporting: open the [Security tab](https://github.com/amikoo-ai/amikoo-testing-factory/security) of this repository and click **Report a vulnerability**. Only the maintainers can see the report.

Please include:

- what the problem is, and what someone could do with it;
- the steps to reproduce it, or a proof of concept;
- the affected skill, agent or script, and the version of Amikoo;
- your tool (Claude Code, Cursor or Codex) and OS, if they matter.

We'll acknowledge your report, keep you updated while we work on a fix, and credit you in the advisory if you'd like.

## Supported versions

Security fixes go into the latest release. Please check that the problem still happens on the latest version before reporting it.

## Scope

In scope: the plugin's skills, agents and scripts in this repository, including the failure capture.

Out of scope: vulnerabilities in the tools Amikoo runs inside (Claude Code, Cursor, Codex), in Playwright, or in the apps you test with it. Please report those to their maintainers.

What the plugin does with your code and data is described in the README, under [Privacy and data](README.md#privacy-and-data).

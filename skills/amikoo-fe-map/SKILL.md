---
name: amikoo-fe-map
description: Map a frontend web app from its source into FE_MAP.md — overview, authentication, module map, per-module analysis (functionalities, user flows, forms, tables) and global features, written for QA. Frontend repos only; writes nothing for a repo with no web UI. Use before writing, planning or repairing tests, or when asked to map, document or understand the app's screens, flows, forms or login.
---

# Amikoo frontend map

Read the frontend source and write one QA-oriented map of the application: what each screen does, how users move through it, and the exact labels, messages and rules a test needs. Test plans, new tests and repairs use it as their description of the app.

## Before you start

- Scope: the project root, or the subdirectory the user names. Stay inside it.
- Output: `qa/FE_MAP.md` under the scope root. Overwrite an existing one. Write no other files.
- Ignore dependency caches, build output, lock files and generated files. Never change source files.

## Step 1: check it is a frontend

A frontend has a web UI built from its source: a manifest that depends on a UI framework (React, Vue, Angular, Svelte, Solid, Preact, Lit, or a meta-framework such as Next, Nuxt, Remix, SvelteKit or Astro), or HTML pages and templates with the scripts that drive them.

- If the scope root is not a frontend but one subfolder is, map that subfolder. If several are, ask which one.
- A full-stack app counts: map its UI only.
- If there is no frontend in scope (backend service, API, library, CLI, infrastructure, or a test suite with no app source), **write nothing**. Answer that no FE map was generated and why: what the repo is, the evidence (manifest, dependencies, entry points), and that this skill only maps frontend apps. Suggest the `amikoo-repo-map` skill for a structural map instead.

## Step 2: map it

Read the README and manifest, then the entry point, router or navigation, pages, components, state and validation code. Write the five sections in `references/fe-map-format.md`, in this order: 1 Overview, 2 Authentication, 3 Module Map, 4 Modules Analysis, 5 Global Features. Build the Module Map before analysing modules: section 4 has one entry per row of section 3, in the same order.

Write for a tester:

- Quote UI text exactly as the source has it: headings, labels, placeholders, buttons, toasts, errors, empty states.
- State validation rules, limits and defaults as the code enforces them, not as the README claims.
- List seeded or demo accounts if the source declares them.
- Behavior that looks unintended is still documented as it is; say what the code does.

## Step 3: write the file

`qa/FE_MAP.md` starts with `# <app name> — application knowledge`, then `Generated <local date> from <app path>.`, then sections 1 to 5 separated by two blank lines. Use repo-relative paths.

## Report

Return the map path, the number of modules found, and one line per section. If nothing was written, return only the reason from Step 1.

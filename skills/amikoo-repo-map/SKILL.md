---
name: amikoo-repo-map
description: Map a repository into REPO_MAP.md — apps and packages, entry points, module boundaries, frontend routes, backend routes, data flows, and how to run and test it. Use before planning tests or auditing coverage, or when asked to explore, map, or understand the structure of a codebase, its routes, modules, or integrations.
---

# Amikoo repo map

Inspect the source and write one map of the repository. Coverage audits and test plans use it to find the modules a behavior lives in.

## Before you start

- Scope: the project root, or the subdirectory the user names. Stay inside it.
- Output: `qa/REPO_MAP.md` under the scope root. If a `REPO_MAP.md` already exists at the scope root, update that one instead. Write no other files.
- If a map exists, refresh only the sections the user asked about and keep the rest.

## Steps

1. Start with the README, project manifests, workspace configuration and top-level source folders. Identify each app, service and shared package, and in a monorepo which package owns each part.
2. Trace entry points and module boundaries through imports, registrations and configuration. Ignore dependency caches, build output, generated files and coverage reports unless an entry point depends on them. Use checked-in config examples to find environment requirements. Never reproduce credentials or secret values.
3. Frontend: trace bootstrap, layouts, the router or file-based routes, and representative routes from page to component, state or data hook, and API client. Note shared UI, authentication, navigation and feature modules. Distinguish routes registered in code from components that merely exist.
4. Backend: trace route registrations into handlers, services and persistence. Identify boundaries between frontend, backend, shared contracts and external integrations from actual call sites or configuration.
5. Tests: find where each kind of test lives and which commands run it, from manifests and config, without running them.

Section layout: `references/map-format.md`.

## Rules

- Cite source paths for important relationships, as repo-relative links.
- Label inferences. A folder name or README claim is not proof of runtime behavior.
- If there is no application code in scope, inventory what exists and say so under **Limits**.

## Report

Return the map path and one or two lines on what you inspected and what you could not confirm.

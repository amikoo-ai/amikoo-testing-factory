# REPO_MAP.md format

Use these sections, in this order.

## Overview

What the repo contains and the stack, verified from manifests (not guessed from folder names).

## Directory tree

A text tree with the relevant folders, entry points and config files. Summarize repetitive branches and say where the tree is abbreviated.

## Module inventory

| Module | Responsibility | Path or entry point | Depends on / called by |
|---|---|---|---|

Cover each app and each major feature or shared package.

## Routes and data flows

Frontend routes:

| URL or pattern | Page | Data source |
|---|---|---|

Backend routes:

| Method + path | Handler | Persistence / integration |
|---|---|---|

Then a few representative end-to-end flows as short chains of file paths, for example
`<page component> → <API client module> → <server route file> → <data access module>`, with the project's real paths.

## Run and test

Commands from manifests and config (not executed), and where each kind of test lives: unit, integration/API, end-to-end, with the runner and config file for each.

## Limits

Dynamically registered behavior, missing source, or anything that could not be confirmed by inspection.

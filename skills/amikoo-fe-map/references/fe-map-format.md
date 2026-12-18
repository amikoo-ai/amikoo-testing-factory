# FE_MAP.md format

Five sections, in this order, each starting with the heading shown.

## Writing rules

- Only the map itself: no preamble, no notes about how it was made.
- No transparency notices, disclaimers, "VERIFIED" or "CONFIRMED" stamps, or "Documentation Status" lines.
- No mention of tools or AI models.
- No checklists of completed or pending tasks.
- No emojis.
- Plain Markdown that reads well in an `.md` file.

## Section 1

```
### 1. Application Overview
```

A few sentences: the application's purpose, who uses it, its main features and the problem it solves. No technical detail or per-module description yet. End with the files it is based on (README, manifest).

## Section 2

```
### 2. Authentication
```

The login flow, its components, the authentication methods and the security features. Cover:

- Method (SSO, email, and so on)
- Fields (labels, types)
- Landing page description

Also include related features such as sign-up, password recovery or multi-factor authentication, and say when one does not exist. If the source declares demo or seeded accounts, list them.

## Section 3

```
### 3. Module Map
```

Structure and hierarchy, not visual design. One table, followed by any short notes it needs:

| # | Module | Route | What it does | Has sub-tabs? | Key actions |
|---|---|---|---|---|---|

If the app has several roles (for example admin and member), include the role in the Module column. If the app has no URL routes, put whatever selects the screen (tab id, state key) in the Route column and say so above the table.

## Section 4

```
### 4. Modules Analysis
```

One entry per module in section 3, numbered to match:

```
### 4.<module number> <module name>
**Route:** `route/of/the/module`
**Purpose:** (One sentence)

#### Functionalities
- (List of actions)

#### User Flows
(Step-by-step flows)

#### Forms
| Field | Type | Required | Notes |

#### Tables
**[Table name]:**
- Columns: [all column headers exactly as shown]
- Row actions: [all available actions per row]
- Filters: [available filters]
```

Omit Forms or Tables when a module has none.

## Section 5

```
### 5. Global Features
```

Features reachable from anywhere in the app:

- User profile / account settings
- Notifications
- Global search
- Workspace / organization / tenant switcher
- Help or support access
- Any global settings or configuration panels

One block per feature. Keep a block for a feature the app lacks and say it is not present.

```
#### [Feature Name]
- **Location:**
- **Description:**
- **Available Actions:**
```

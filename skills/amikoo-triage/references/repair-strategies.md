# Repair strategies

How to repair a test-bug once triage has classified it. Follow the plugin's selector and waiting rules (`amikoo-write-tests` → `references/test-rules.md`); they win wherever this file disagrees.

Always fix the root cause, not the symptom. Read the failing test and every file it imports; the fix often belongs in a page object or helper, and the same broken locator or step may appear in several files. List every file you checked as affected or not affected in the triage entry, and fix every affected location.

## 1. Locator failure

Symptoms: element not found, strict-mode violation (several matches), timeout waiting for a locator, wrong attribute.

1. Take the failed locator from `selector` in the capture (or the error) and the line to change from its `location`.
2. Find the intended element in the page at failure: the capture's `elements.items` (match by text, role, label or attributes) confirmed on the numbered screenshot by its number, `error-context.md`, or an `amikoo-explore` snapshot.
3. Compare what the test expected with what is there now: renamed text, changed role, moved into a dialog or a region.
4. Write the new locator by the plugin's priority: role + accessible name, label, placeholder, text the page shows, then test id. Scope with a container (`getByRole('dialog', { name: … }).getByRole('button', { name: 'Save' })`) or `filter({ has: … })` / `filter({ hasText: … })` instead of indexes.
5. The new locator must match exactly one element. Note one or two alternatives in the triage entry in case the first proves unstable.

Never use: generated class names (`css-abc123`, `btn-x7k2p`), style or SVG attributes (`style`, `fill`, `viewBox`, `d`), `aria-hidden`, positional indexes, or XPath. If an old test uses an XPath, translate it: `//button[normalize-space()='Submit']` → `getByRole('button', { name: 'Submit' })`; `//div[normalize-space()='Total']/following-sibling::span` → scope to the region that contains "Total" and use `getByText`.

## 2. UI flow change

Symptoms: the test can't reach or complete the action because the path through the UI changed.

Ask:

- Is the failing action still valid in the current UI? If not, it's a flow change.
- Does it now need a prerequisite: open a menu, dismiss a modal or cookie banner, switch a tab, complete OTP or MFA?
- Did the action move somewhere else?

Repair with one of:

- **insert before** — add the missing prerequisite step(s) before the failing line.
- **replace** — replace the step when the path to the action changed.
- **remove** — delete a step that is no longer part of the flow (a removed confirmation dialog).
- **insert after** — add a follow-up step the action now requires.

Check the spec before changing the flow: if the spec still describes the old flow, this is an app-bug or needs-decision, not a test-bug. Iframes and shadow DOM: flag for manual review; don't guess.

Add waiting only when the path is confirmed correct, the element exists in the flow, and the failure comes from rendering, loading or animation — and then wait for a condition (`expect(…).toBeVisible()`, `waitForResponse`, `toHaveURL`), never a fixed delay. Never use waits to mask a wrong path, a missing step or a wrong locator.

## 3. Data dependency

Symptoms: a hard-coded value changed, data is missing, "not found" / "no results", a required field is new, options changed.

1. What does the test expect (values in actions and assertions)?
2. What is actually on the page at failure? Any error messages ("required", "not found")?
3. Is the value hard-coded or created by the test?
4. Trace backwards: where should this data come from? Fix the step that **provides** the data, not the step that expects it.

Fix by:

- Creating the data in the test or a fixture, so it no longer depends on what exists (preferred, per test isolation).
- Updating a hard-coded value only when the new value is visible on the page **and** the spec allows it.
- Asserting format or presence instead of an exact value only when the spec says the value is dynamic, or the user approves. It loosens the assertion, so the assertion check flags it; give the reason in the triage entry.

If the data needed can't be determined, don't guess: change nothing, and say in the triage entry exactly what the user must provide.

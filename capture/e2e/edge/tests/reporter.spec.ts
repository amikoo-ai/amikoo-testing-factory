import { test, expect } from '@playwright/test';

// #6: the page is gone when the test fails, so the capture's own page calls fail. The recorded
// failure must still be the test's.
test('EDGE page closed before the failure', async ({ page }) => {
  await page.goto('/');
  await page.close();
  expect(1, 'the original failure').toBe(2);
});

// #7: with two failed soft assertions, locator, location and error all describe the first.
test('EDGE two soft assertions', async ({ page }) => {
  await page.goto('/');
  await expect.soft(page.getByText('First missing text')).toBeVisible({ timeout: 500 });
  await expect.soft(page.getByText('Second missing text')).toBeVisible({ timeout: 500 });
});

// #4: a page with more elements than dom_elements.json holds is reported as truncated.
test('EDGE more elements than the list holds', async ({ page }) => {
  await page.setContent(Array.from({ length: 300 }, (_, i) => `<button>Button ${i}</button>`).join('\n'));
  await page.getByRole('button', { name: 'Button 999' }).click({ timeout: 500 });
});

// #9: a failure with no page has a capture status of `missing` (run alone with --grep).
test('EDGE api only', async () => {
  expect(1).toBe(2);
});

// #10: a run where everything passes (run alone with --grep).
test('EDGE passes', async () => {
  expect(1).toBe(1);
});

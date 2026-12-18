import { test } from '@playwright/test';

// F04: see same-title-a.spec.ts.
test('EDGE same title in two files', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Missing in file b' }).click();
});

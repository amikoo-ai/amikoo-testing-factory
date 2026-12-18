import { test } from '@playwright/test';

// F04: two files with a test of the same title; each must stay its own summary entry, with its own capture.
test('EDGE same title in two files', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Missing in file a' }).click();
});

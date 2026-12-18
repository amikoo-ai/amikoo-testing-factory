import { test } from '@playwright/test';

// #8: tests generated in a loop share a file and a line; each must get its own capture, in each of
// the edge project's two Playwright projects.
for (const who of ['alpha', 'beta']) {
  test(`EDGE loop ${who}`, async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: `Missing ${who}` }).click();
  });
}

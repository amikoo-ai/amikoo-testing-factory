import { expect, test } from '@playwright/test';

// F02: passes slowly, so two runs started together overlap while their workers start.
test('EDGE slow pass', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId('login-submit')).toBeVisible();
});

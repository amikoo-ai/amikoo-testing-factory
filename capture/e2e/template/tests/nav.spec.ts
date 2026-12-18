// No project fixture: test comes straight from '@playwright/test'.
import { test, expect } from '@playwright/test';

test('member sees the class calendar', async ({ page }) => {
  await page.goto('/');
  await page.getByPlaceholder('you@example.com').fill('member@example.com');
  await page.locator('input[type="password"]').fill('member123');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('heading', { name: 'Class Calendar' })).toBeVisible();
});

test('BROKEN tab that does not exist for admins', async ({ page }) => {
  await page.goto('/');
  await page.getByPlaceholder('you@example.com').fill('admin@example.com');
  await page.locator('input[type="password"]').fill('admin123');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.getByRole('button', { name: 'Payments' }).click();
});

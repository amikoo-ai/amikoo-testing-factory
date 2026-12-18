import { test, expect } from './fixtures';

test('admin signs in and sees the admin tabs', async ({ loginPage, page }) => {
  await loginPage.login('admin@example.com', 'admin123');
  await expect(page.getByRole('button', { name: 'Members' })).toBeVisible();
});

test('BROKEN stale locator: sign-in button renamed', async ({ loginPage, page }) => {
  await loginPage.loginWithOldButton('admin@example.com', 'admin123');
  await expect(page.getByRole('button', { name: 'Members' })).toBeVisible();
});

test('BROKEN wrong assertion: error text changed', async ({ loginPage, page }) => {
  await loginPage.login('nobody@example.com', 'wrong');
  await expect(page.getByText('Wrong username or password')).toBeVisible();
});

// #3: an afterEach that navigates away must not change what is captured.
// #5: the captured form fields hold what the test typed, not their HTML attributes; a password
// field holds only its length.
import { test } from '@playwright/test';

test.afterEach(async ({ page }) => {
  await page.goto('about:blank');
});

test('EDGE afterEach navigates away', async ({ page }) => {
  await page.goto('/');
  await page.getByPlaceholder('you@example.com').fill('typed@example.com');
  // Built at run time, as a password read from the environment would be: the capture's code
  // snippet must not hold it either.
  await page.getByLabel('Password').fill(['typed', 'secret', '1234'].join('-'));
  await page.getByRole('button', { name: 'Log In' }).click();
});

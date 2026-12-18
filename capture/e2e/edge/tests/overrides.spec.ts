import { test as base } from '@playwright/test';

// #2: a project's own `page`, built from `browser` without asking for the base `page` fixture.
const test = base.extend({
  page: async ({ browser }, use, testInfo) => {
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    const page = await context.newPage();
    await use(page);
    await context.close();
  },
});

test('EDGE page built from browser', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Log In' }).click();
});

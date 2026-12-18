import type { Page } from '@playwright/test';

export class LoginPage {
  page: Page;
  constructor(page: Page) {
    this.page = page;
  }
  async open() {
    await this.page.goto('/');
  }
  async login(email: string, password: string) {
    await this.page.getByPlaceholder('you@example.com').fill(email);
    await this.page.locator('input[type="password"]').fill(password);
    await this.page.getByRole('button', { name: 'Sign In' }).click();
  }
  // Broken on purpose: the button says "Sign In".
  async loginWithOldButton(email: string, password: string) {
    await this.page.getByPlaceholder('you@example.com').fill(email);
    await this.page.locator('input[type="password"]').fill(password);
    await this.page.getByRole('button', { name: 'Log In' }).click();
  }
}

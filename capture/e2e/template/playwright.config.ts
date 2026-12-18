import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';

// The demo app in ../app (one static page, no dependencies). The projects built from this
// template live in e2e/projects/<name>/, two levels below e2e/.
const app = path.resolve(process.cwd(), '..', '..', 'app', 'server.mjs');
const port = Number(process.env.DEMO_PORT || 5199);

export default defineConfig({
  testDir: './tests',
  timeout: 20_000,
  expect: { timeout: 4_000 },
  workers: 2,
  reporter: [['html', { open: 'never' }]],
  use: { baseURL: `http://127.0.0.1:${port}`, actionTimeout: 4_000, screenshot: 'only-on-failure' },
  webServer: {
    command: `node "${app}" ${port}`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: true,
    timeout: 30_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});

import { defineConfig } from '@playwright/test';

/** Runs against a live stack (`./scripts/start.sh`, default http://localhost:8080). Override with E2E_BASE_URL / E2E_PASSWORD. */
export default defineConfig({
  testDir: './tests',
  timeout: 240_000,           // generous: a throttled login (10/min/IP) waits and retries
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080', locale: 'fa-IR', timezoneId: 'Asia/Tehran', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
});

import { defineConfig, devices } from '@playwright/test';

// The e2e tests run against the dev server with the mock API switched on.
const PORT = 4173;

export default defineConfig({
  testDir: './e2e',
  testIgnore: process.env.SHOTS ? [] : ['**/shots.spec.ts'],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run dev:mocks -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } },
  ],
});

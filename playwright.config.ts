import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.e2e.ts',
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:9596',
    launchOptions: {
      executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    }
  },
  webServer: {
    command: 'bun --bun vite --host 127.0.0.1 --port 9596 --strictPort --mode test',
    url: 'http://127.0.0.1:9596',
    reuseExistingServer: false,
    env: { LABEL_DB_PATH: ':memory:', LIVMO_USB_OFFLINE: '1' }
  }
});

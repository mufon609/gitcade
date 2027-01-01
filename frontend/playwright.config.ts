import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  use: { baseURL: 'http://localhost:3100' },
  webServer: {
    command: 'npm run build && npm run start',
    url: 'http://127.0.0.1:3100',
    reuseExistingServer: true
  }
});

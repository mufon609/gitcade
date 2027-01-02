import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  testMatch: process.env.BACKEND_URL === 'http://localhost:3043' ? 'owner.spec.ts' : 'journeys.spec.ts',
  use: { baseURL: 'http://localhost:3100' },
  webServer: {
    command: 'npm run start',
    url: 'http://localhost:3100'
  }
});

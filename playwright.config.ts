import { defineConfig } from '@playwright/test';

// Uses the Edge already installed on Windows. Set BROWSER_CHANNEL=chrome elsewhere.
export default defineConfig({
  testDir: 'e2e',
  testIgnore: ['demo.spec.ts', 'live.spec.ts'],
  timeout: 60_000,
  workers: 2,
  use: { channel: process.env.BROWSER_CHANNEL ?? 'msedge', colorScheme: 'light' },
});

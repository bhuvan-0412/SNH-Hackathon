import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

// Checks the deployed copy named by LIVE_URL.
export default defineConfig({ ...base, testIgnore: [], testMatch: 'live.spec.ts', workers: 1 });

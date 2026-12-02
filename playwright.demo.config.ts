import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

// Runs the demo story and saves its screenshots to docs/screens.
export default defineConfig({ ...base, testIgnore: [], testMatch: 'demo.spec.ts', workers: 1 });

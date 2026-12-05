// The guided tour, end to end: every button does what its "Look" line promises, inside real frames.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { startServer } from '../src/server/server.ts';

test('the guided tour tells the whole story in a private sandbox', async ({ browser }) => {
  test.setTimeout(120_000);
  const server = await startServer({ dbPath: join(mkdtempSync(join(tmpdir(), 'waypoint-tour-')), 'log.db'), port: 0, dist: 'dist' });
  const url = `http://localhost:${server.port}`;
  const errors: string[] = [];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${url}/tour`);

  const left = page.frameLocator('.device:first-child iframe').locator('body');
  const phone = page.frameLocator('.device.phone iframe').locator('body');
  const step = async (button: string) => {
    await page.getByRole('button', { name: button }).click();
    await expect(page.locator('.current button:not([aria-disabled=true]), .finale').first()).toBeVisible({ timeout: 30_000 });
  };

  await expect(left.locator('.top [role=status]')).toHaveText('Synced', { timeout: 30_000 });
  await expect(phone.locator('.top [role=status]')).toHaveText('Synced', { timeout: 30_000 });

  await step('Plan for Market Yard');
  await expect(left.locator('[data-key="alloc/s3/water"]')).toHaveValue('120');
  await step('Cut the laptop’s network');
  await expect(left.locator('.top [role=status]')).toHaveText(/^Offline, \d+ kept here$/);
  await step('Ravi saves 80 and corrects stock');
  await expect(phone.locator('[data-key="alloc/s3/water"]')).toHaveValue('80');
  await step('Kill the laptop');
  const receipt = left.getByRole('dialog');
  await expect(receipt).toContainText('The side panel is now a sheet');
  await expect(receipt).toContainText('It was 46 left; it is now 34 short.');
  await expect(receipt).toContainText('Ravi saved 80 while yours, "120", was unsaved.');
  await expect(receipt).toContainText('Laptop did not close normally');
  await page.waitForTimeout(700); // let the receipt finish rising before the README picture
  await page.screenshot({ path: 'docs/screens/0-tour-receipt.png' });
  await step('Keep Asha’s 120');
  await expect(phone.locator('[data-key="alloc/s3/water"]')).toHaveValue('120');
  await step('Hand over to Ravi');
  await expect(phone.getByRole('dialog')).toContainText('Asha handed this to you');
  await expect(phone.getByRole('dialog')).toContainText('Unsaved "North gate only. Main road is flooded." is back');
  await step('Take over');
  await expect(phone.locator('[data-key="note/s3"]')).toHaveValue('North gate only. Main road is flooded.');
  await expect(left.locator('.notice.give')).toContainText('Ravi took over');
  await step('Revoke Ravi’s editing');
  await expect(phone.locator('.panel')).toContainText('You can look but not save.');
  await expect(page.locator('.finale')).toBeVisible();

  // The sandbox is private: the main plan never saw any of it.
  expect(server.store.head()).toBe(0);
  await context.close();
  await server.stop();
  expect(errors).toEqual([]);
});

test('a tour reopened after the server restarted starts again by itself', async ({ browser }) => {
  test.setTimeout(90_000);
  const first = await startServer({ dbPath: join(mkdtempSync(join(tmpdir(), 'waypoint-tour-')), 'log.db'), port: 0, dist: 'dist' });
  const port = first.port;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`http://localhost:${port}/tour`);
  const left = page.frameLocator('.device:first-child iframe').locator('body');
  await expect(left.locator('.top [role=status]')).toHaveText('Synced', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Plan for Market Yard' }).click();
  await expect(page.locator('.progress')).toHaveText('Step 2 of 8', { timeout: 30_000 });
  const space = await page.evaluate(() => JSON.parse(sessionStorage.getItem('waypoint:tour')!).space);

  // A restart on a fresh disk, as on Render's free plan: the sandbox is gone.
  await first.stop();
  const second = await startServer({ dbPath: join(mkdtempSync(join(tmpdir(), 'waypoint-tour-')), 'log.db'), port, dist: 'dist' });
  await page.reload();
  await expect(page.getByText('The demo server had restarted, so the tour started again.')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.progress')).toHaveText('Step 1 of 8');
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('waypoint:tour')!).space)).not.toBe(space);
  await expect(left.locator('.top [role=status]')).toHaveText('Synced', { timeout: 30_000 });
  await context.close();
  await second.stop();
});

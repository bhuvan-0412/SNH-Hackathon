// The story told in DEMO.md, step by step. Running it proves every label the script names
// exists, and saves the screenshots used in the README. Run with: npm run demo:shots
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { startServer } from '../src/server/server.ts';

const SHOTS = 'docs/screens';
const LAPTOP = { width: 1280, height: 800 };
const TABLET = { width: 820, height: 1180 };
const PHONE = { width: 390, height: 844 };

test('the demo story', async ({ browser }) => {
  test.setTimeout(180_000);
  mkdirSync(SHOTS, { recursive: true });
  const server = await startServer({ dbPath: join(mkdtempSync(join(tmpdir(), 'waypoint-demo-')), 'log.db'), port: 0, dist: 'dist' });
  const url = `http://localhost:${server.port}`;
  const errors: string[] = [];
  const open = async (viewport: { width: number; height: number }, device: string) => {
    const context = await browser.newContext({ viewport, colorScheme: 'light' });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${url}/?device=${device}`);
    return { context, page };
  };
  // Wait for the receipt to finish rising (finite animations only; the sync pulse never ends).
  const shot = async (page: Page, name: string) => {
    await page.evaluate(() => Promise.all(document.getAnimations()
      .filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  };
  const status = (page: Page) => page.locator('.top [role=status]');
  const stage = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`\\d\\. ${name}`) }).click();
  const field = (page: Page, key: string) => page.locator(`.panel [data-key="${key}"]`);
  const truck = (page: Page, t: string) => page.locator(`[data-truck="${t}"]`);
  const save = (page: Page) => page.locator('.panel').getByRole('button', { name: 'Save' }).click();

  // Scene 1. Asha plans on her laptop. Ravi and the tablet have been used before.
  const laptop = await open(LAPTOP, 'laptop');
  const tablet = await open(TABLET, 'tablet');
  const phone = await open(PHONE, 'phone');
  await shot(laptop.page, '0-front-page');
  await laptop.page.getByRole('button', { name: 'Continue as Asha' }).click();
  await tablet.page.getByRole('button', { name: 'Continue as Asha' }).click();
  await phone.page.getByRole('button', { name: 'Continue as Ravi' }).click();
  for (const d of [laptop, tablet, phone]) await expect(status(d.page)).toHaveText('Synced');
  await tablet.page.evaluate(() => navigator.serviceWorker.ready);
  await tablet.page.close();

  const lp = laptop.page;
  await stage(lp, 'Allocate');
  await lp.getByRole('button', { name: 'Market Yard' }).click();
  await lp.getByLabel('Percent of need').fill('70');
  await field(lp, 'note/s3').fill('North gate only. Main road is flooded.');
  await field(lp, 'alloc/s3/water').click();
  await field(lp, 'alloc/s3/water').pressSequentially('120');
  await expect(status(lp)).toHaveText('Synced');
  await shot(lp, '1-laptop-planning');

  // Scene 2. The laptop loses its connection and keeps working.
  await laptop.context.setOffline(true);
  await expect(status(lp)).toContainText('Offline');
  await field(lp, 'alloc/s3/food').fill('150');
  await expect(status(lp)).toHaveText(/^Offline, [0-9]+ kept here$/);
  await shot(lp, '2-laptop-offline');

  // Scene 3. Meanwhile Ravi, on his phone, saves water for the same shelter and corrects the stock.
  const pp = phone.page;
  await stage(pp, 'Allocate');
  await pp.getByRole('button', { name: 'Market Yard' }).click();
  await field(pp, 'alloc/s3/water').fill('80');
  await save(pp);
  await pp.getByRole('button', { name: 'Close' }).click();
  await pp.getByLabel('Correct the stock count').fill('320');
  await pp.getByRole('button', { name: 'Update' }).click();
  await expect(status(pp)).toHaveText('Synced');

  // Scene 4. Asha picks up the tablet.
  const tp = await tablet.context.newPage();
  tp.on('pageerror', (e) => errors.push(String(e)));
  await tp.goto(`${url}/?device=tablet`);
  const receipt = tp.getByRole('dialog');
  await expect(receipt).toContainText('on Laptop');
  await expect(receipt).toContainText('The side panel is now a sheet');
  await expect(receipt).toContainText('It was 46 left; it is now 34 short.');
  await expect(receipt).toContainText('Ravi saved 80 while yours, "120", was unsaved.');
  await expect(receipt).toContainText('Unsaved "North gate only. Main road is flooded." is back');
  await expect(receipt).toContainText('Laptop did not close normally and may hold newer edits.');
  await shot(tp, '3-tablet-receipt');
  await tp.getByRole('button', { name: 'Carry on' }).click();
  await expect(field(tp, 'alloc/s3/water')).toBeFocused();
  await expect(tp.locator('.choose')).toContainText('Ravi saved 80 after you started typing.');
  await shot(tp, '4-tablet-choice');
  await tp.getByRole('button', { name: 'Save mine: 120' }).click();
  await expect(field(tp, 'alloc/s3/food')).toHaveValue('');

  // Scene 5. The food figure is still only on the offline laptop. Carry it across.
  await lp.getByRole('button', { name: 'Menu' }).click();
  await lp.getByRole('button', { name: 'Carry', exact: true }).click();
  await lp.getByRole('button', { name: 'Make a carry code' }).click();
  const code = await lp.getByTestId('code').innerText();
  await shot(lp, '5-laptop-carry');
  const downloading = lp.waitForEvent('download');
  await lp.getByRole('link', { name: 'Save file' }).click();
  const file = await (await downloading).path();
  await tp.getByRole('button', { name: 'Menu' }).click();
  await tp.getByRole('button', { name: 'Carry', exact: true }).click();
  await tp.getByRole('button', { name: 'Bring work here instead' }).click();
  await tp.getByLabel('The file from the other device').setInputFiles(file);
  await tp.getByLabel('Code').fill(code);
  await tp.getByRole('button', { name: 'Bring it here' }).click();
  await expect(receipt).toContainText('Unsaved "150" is back');
  await tp.getByRole('button', { name: 'Carry on' }).click();
  await expect(field(tp, 'alloc/s3/food')).toHaveValue('150');
  await tp.locator('.panel').getByRole('button', { name: 'Save' }).first().click();
  await expect(status(tp)).toHaveText('Synced');
  await laptop.context.close();

  // Scene 6. Trucks. Two shelters, two trucks.
  await stage(tp, 'Allocate');
  await tp.getByRole('button', { name: 'Canal Road School' }).click();
  await field(tp, 'alloc/s1/water').fill('60');
  await save(tp);
  await stage(tp, 'Route');
  await tp.getByLabel('Truck for Market Yard').selectOption('t1');
  await tp.getByLabel('Truck for Canal Road School').selectOption('t2');
  await stage(tp, 'Review');
  await expect(tp.locator('main')).toContainText('Market Yard has text you have not saved.');
  await shot(tp, '6-tablet-review');
  await tp.getByRole('listitem').filter({ hasText: 'Note for Market Yard' }).getByRole('button', { name: 'Open' }).click();
  await field(tp, 'note/s3').press('Tab');
  await tp.locator('form.field').filter({ has: tp.locator('[data-key="note/s3"]') }).getByRole('button', { name: 'Save' }).click();
  await stage(tp, 'Review');
  await expect(tp.locator('main')).toContainText('Nothing is in the way');
  await stage(tp, 'Dispatch');
  await truck(tp, 't1').getByLabel('Loaded and counted').check();
  await truck(tp, 't1').getByLabel('Driver briefed').check();
  await truck(tp, 't1').getByRole('button', { name: 'Send Truck 1' }).click();
  await expect(truck(tp, 't1')).toContainText('Sent by Asha');
  await truck(tp, 't2').getByLabel('Loaded and counted').check();
  await expect(status(tp)).toHaveText('Synced');
  await shot(tp, '7-tablet-dispatch');
  await tablet.context.close();

  // Optional scene. Ravi tries to change a load that has already left.
  await pp.reload();
  await expect(status(pp)).toHaveText('Synced');
  if (await pp.getByRole('button', { name: 'Carry on' }).isVisible()) await pp.getByRole('button', { name: 'Carry on' }).click();
  await stage(pp, 'Allocate');
  await pp.getByRole('button', { name: 'Market Yard' }).click();
  await expect(pp.locator('.panel')).toContainText('This load has left, so its amounts are fixed.');
  await shot(pp, '9-phone-locked');

  // Scene 7, end. On the phone, Asha signs in and finds the dispatch half done.
  await pp.getByRole('button', { name: 'Menu' }).click();
  await pp.getByRole('button', { name: 'Sign out' }).click();
  await pp.getByRole('button', { name: 'Continue as Asha' }).click();
  await expect(pp.getByRole('dialog')).toContainText('1 of 2 trucks sent. Continue with Truck 2.');
  await expect(pp.getByRole('dialog')).toContainText('Truck 2: Loaded and counted');
  await shot(pp, '8-phone-unfinished');

  await server.stop();
  expect(errors).toEqual([]);
});

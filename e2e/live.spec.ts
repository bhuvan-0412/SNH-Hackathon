// Checks a deployed copy over HTTPS. Run with: LIVE_URL=https://… npx playwright test --config playwright.live.config.ts
// It leaves the shared demo plan as it found it: everything it types is discarded or emptied.
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { expect, test, type Page } from '@playwright/test';

const url = process.env.LIVE_URL!;
const status = (page: Page) => page.locator('.top [role=status]');
const field = (page: Page, key: string) => page.locator(`.panel [data-key="${key}"]`);
const stage = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`\\d\\. ${name}`) }).click();
const leaveReceipt = async (page: Page) => {
  const carryOn = page.getByRole('button', { name: 'Carry on' });
  if (await carryOn.isVisible().catch(() => false)) await carryOn.click();
};

test('the deployed site syncs, opens offline and carries work', async ({ browser }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const device = async (name: string) => {
    const context = await browser.newContext({ viewport: { width: 1100, height: 800 } });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${url}/?device=${name}`, { timeout: 120_000 });
    await page.getByRole('button', { name: 'Continue as Asha' }).click();
    await expect(status(page)).toHaveText('Synced', { timeout: 30_000 });
    await leaveReceipt(page);
    return { context, page };
  };
  const a = await device('livecheck-a');
  const b = await device('livecheck-b');
  expect(new URL(a.page.url()).protocol).toBe('https:');

  // Live sync between two browsers, through Render's proxy.
  const mark = `live check ${Date.now()}`;
  await stage(a.page, 'Allocate');
  await a.page.getByRole('button', { name: 'Hill View College' }).click();
  await field(a.page, 'note/s5').fill(mark);
  await a.page.locator('form.field').filter({ has: a.page.locator('[data-key="note/s5"]') }).getByRole('button', { name: 'Save' }).click();
  await stage(b.page, 'Allocate');
  await b.page.getByRole('button', { name: 'Hill View College' }).click();
  await expect(field(b.page, 'note/s5')).toHaveValue(mark, { timeout: 15_000 });

  // Opens with no network over HTTPS.
  await b.page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    for (let i = 0; i < 100 && !(await caches.match('/')); i++) await new Promise((r) => setTimeout(r, 100));
  });
  await b.context.setOffline(true);
  await b.page.reload();
  await leaveReceipt(b.page);
  await expect(status(b.page)).toContainText('Offline');

  // Carry by QR, from an offline device to another offline one.
  await a.context.setOffline(true);
  await expect(status(a.page)).toContainText('Offline');
  await field(a.page, 'alloc/s5/water').fill('7');
  await a.page.getByRole('button', { name: 'Menu' }).click();
  await a.page.getByRole('button', { name: 'Carry', exact: true }).click();
  await a.page.getByRole('button', { name: 'Make a carry code' }).click();
  const code = await a.page.getByTestId('code').innerText();
  await expect(a.page.getByRole('dialog')).not.toContainText('running on this computer only');
  const { data, width, height } = PNG.sync.read(await a.page.locator('.qr').screenshot());
  const link = jsQR(new Uint8ClampedArray(data), width, height)?.data ?? '';
  expect(link.startsWith(`${url}/#carry=`)).toBe(true);
  await b.page.goto(link.replace(`${url}/`, `${url}/?device=livecheck-b`));
  await b.page.getByLabel('Code').fill(code);
  await b.page.getByRole('button', { name: 'Bring it here' }).click();
  await expect(b.page.getByRole('dialog')).toContainText('Unsaved "7" is back');
  await leaveReceipt(b.page);
  await expect(field(b.page, 'alloc/s5/water')).toHaveValue('7');

  // Put the demo plan back: discard the carried draft and empty the note, on both devices.
  await b.context.setOffline(false);
  await expect(status(b.page)).toHaveText('Synced', { timeout: 30_000 });
  await b.page.locator('form.field').filter({ has: b.page.locator('[data-key="alloc/s5/water"]') }).getByRole('button', { name: 'Discard' }).click();
  await field(b.page, 'note/s5').fill('');
  await b.page.locator('form.field').filter({ has: b.page.locator('[data-key="note/s5"]') }).getByRole('button', { name: 'Save' }).click();
  await expect(status(b.page)).toHaveText('Synced', { timeout: 30_000 });
  await a.context.setOffline(false);
  await expect(status(a.page)).toHaveText('Synced', { timeout: 30_000 });
  await expect(field(a.page, 'note/s5')).toHaveValue('');
  await expect(field(a.page, 'alloc/s5/water')).toHaveValue('');
  await a.page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  for (const d of [a, b]) {
    await d.page.locator('.panel').getByRole('button', { name: 'Close' }).click();
    await stage(d.page, 'Needs');
  }
  await expect(status(a.page)).toHaveText('Synced');
  // Leave the way a person closing the tab would, so no device is reported as stranded.
  for (const d of [a, b]) await d.page.goto('about:blank');
  const visitor = await device('livecheck-c');
  await expect(visitor.page.locator('.notice.gap')).toHaveCount(0);
  await visitor.page.goto('about:blank');
  expect(errors).toEqual([]);
});

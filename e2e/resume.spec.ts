import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { startServer } from '../src/server/server.ts';

type Server = Awaited<ReturnType<typeof startServer>>;
interface World {
  url: string;
  device: (size?: { width: number; height: number }) => Promise<{ context: BrowserContext; page: Page }>;
  restart: () => Promise<void>;
  stop: () => Promise<void>;
  server: () => Server;
}

/** Each device is its own browser profile: separate storage, separate network, same server. */
const test = base.extend<{ world: World }>({
  world: async ({ browser }, use) => {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'waypoint-e2e-')), 'log.db');
    let server = await startServer({ dbPath, port: 0, dist: 'dist' });
    let up = true;
    const { port } = server;
    const url = `http://localhost:${port}`;
    const contexts: BrowserContext[] = [];
    const errors: string[] = [];
    await use({
      url,
      device: async (viewport = { width: 1280, height: 800 }) => {
        const context = await browser.newContext({ viewport });
        contexts.push(context);
        const page = await context.newPage();
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.goto(url);
        return { context, page };
      },
      stop: async () => { await server.stop(); up = false; },
      restart: async () => { server = await startServer({ dbPath, port, dist: 'dist' }); up = true; },
      server: () => server,
    });
    for (const c of contexts) await c.close();
    if (up) await server.stop();
    expect(errors).toEqual([]);
  },
});

const signIn = (page: Page, user: string) => page.getByRole('button', { name: `Continue as ${user}` }).click();
const stage = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`\\d\\. ${name}`) }).click();
const field = (page: Page, key: string) => page.locator(`.panel [data-key="${key}"]`);
const status = (page: Page) => page.locator('.top [role=status]');
const card = (page: Page, truck: string) => page.locator(`[data-truck="${truck}"]`);

async function plan(page: Page, shelter: string, id: string, amount: string, truck: string) {
  await stage(page, 'Allocate');
  await page.getByRole('button', { name: shelter }).click();
  await field(page, `alloc/${id}/water`).fill(amount);
  await page.locator('.panel').getByRole('button', { name: 'Save' }).click();
  await stage(page, 'Route');
  await page.getByLabel(`Truck for ${shelter}`).selectOption(truck);
}
async function tick(page: Page, truck: string) {
  await card(page, truck).getByLabel('Loaded and counted').check();
  await card(page, truck).getByLabel('Driver briefed').check();
}
const sent = (world: World, truck: string) =>
  world.server().store.since(0, 'Asha').filter((o) => o.key === `sent/${truck}`).length;
const offlineReady = (page: Page) => page.evaluate(async () => {
  await navigator.serviceWorker.ready;
  for (let i = 0; i < 50 && !(await caches.match('/')); i++) await new Promise((r) => setTimeout(r, 100));
});

test('unsaved work, place and cursor move from a laptop to a tablet', async ({ world }) => {
  const laptop = await world.device();
  await signIn(laptop.page, 'Asha');
  await stage(laptop.page, 'Allocate');
  await laptop.page.getByRole('button', { name: 'Market Yard' }).click();
  await field(laptop.page, 'alloc/s3/water').click();
  await field(laptop.page, 'alloc/s3/water').pressSequentially('120');
  await expect(status(laptop.page)).toHaveText('Synced');
  await laptop.context.close();

  const tablet = await world.device({ width: 768, height: 1024 });
  await signIn(tablet.page, 'Asha');
  await expect(tablet.page.getByRole('dialog')).toContainText('The side panel is now a sheet');
  await tablet.page.keyboard.press('Enter');
  await expect(field(tablet.page, 'alloc/s3/water')).toBeFocused();
  await expect(field(tablet.page, 'alloc/s3/water')).toHaveValue('120');
});

test('the app opens with no network and work done there syncs later', async ({ world }) => {
  const { context, page } = await world.device();
  await signIn(page, 'Asha');
  await stage(page, 'Allocate');
  await page.getByRole('button', { name: 'Canal Road School' }).click();
  await offlineReady(page);
  await context.setOffline(true);
  await page.close();

  const reopened = await context.newPage();
  await reopened.goto(world.url);
  await expect(reopened.getByRole('dialog')).toContainText('You are offline');
  await reopened.keyboard.press('Enter');
  await expect(status(reopened)).toContainText('Offline');
  await field(reopened, 'note/s1').fill('Bridge is out, use the ferry');
  await expect(status(reopened)).toContainText('kept here');
  await reopened.reload();
  await reopened.keyboard.press('Enter');
  await expect(field(reopened, 'note/s1')).toHaveValue('Bridge is out, use the ferry');

  await context.setOffline(false);
  await expect(status(reopened)).toHaveText('Synced', { timeout: 15000 });
  const tablet = await world.device({ width: 768, height: 1024 });
  await signIn(tablet.page, 'Asha');
  await expect(tablet.page.getByRole('dialog')).toContainText('Bridge is out, use the ferry');
});

test('a half-finished dispatch carries on from the next truck on another device', async ({ world }) => {
  const laptop = await world.device();
  await signIn(laptop.page, 'Asha');
  await plan(laptop.page, 'Canal Road School', 's1', '50', 't1');
  await plan(laptop.page, 'St. Anne Hall', 's2', '30', 't2');
  await stage(laptop.page, 'Allocate');
  await laptop.page.getByRole('button', { name: 'Canal Road School' }).click();
  await field(laptop.page, 'note/s1').fill('Ring the bell');
  await stage(laptop.page, 'Review');
  await expect(laptop.page.locator('main')).toContainText('Note for Canal Road School has text you have not saved.');
  await stage(laptop.page, 'Allocate');
  await laptop.page.locator('form.field').filter({ has: laptop.page.locator('[data-key="note/s1"]') }).getByRole('button', { name: 'Save' }).click();
  await stage(laptop.page, 'Review');
  await expect(laptop.page.locator('main')).toContainText('Nothing is in the way');
  await stage(laptop.page, 'Dispatch');
  await tick(laptop.page, 't1');
  await card(laptop.page, 't1').getByRole('button', { name: 'Send Truck 1' }).click();
  await expect(card(laptop.page, 't1')).toContainText('Sent by Asha');
  await card(laptop.page, 't2').getByLabel('Loaded and counted').check();
  await expect(status(laptop.page)).toHaveText('Synced');
  await laptop.context.close();

  const phone = await world.device({ width: 390, height: 844 });
  await signIn(phone.page, 'Asha');
  await expect(phone.page.getByRole('dialog')).toContainText('1 of 2 trucks sent. Continue with Truck 2.');
  await expect(phone.page.getByRole('dialog')).toContainText('on another Laptop');
  await phone.page.screenshot({ path: 'test-results/unfinished-phone.png' });
  await phone.page.keyboard.press('Enter');
  await expect(card(phone.page, 't2').getByLabel('Loaded and counted')).toBeChecked();
  await expect(card(phone.page, 't2').getByRole('button', { name: 'Send Truck 2' })).toBeDisabled();
  await card(phone.page, 't2').getByLabel('Driver briefed').check();
  await card(phone.page, 't2').getByRole('button', { name: 'Send Truck 2' }).click();
  await expect(phone.page.locator('main')).toContainText('2 of 2 trucks sent');
  expect([sent(world, 't1'), sent(world, 't2')]).toEqual([1, 1]);
  expect(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a dispatch queued offline survives closing the app and is sent once', async ({ world }) => {
  const { context, page } = await world.device();
  await signIn(page, 'Asha');
  await plan(page, 'Canal Road School', 's1', '50', 't1');
  await stage(page, 'Dispatch');
  await tick(page, 't1');
  await expect(status(page)).toHaveText('Synced');
  await offlineReady(page);
  await context.setOffline(true);
  await expect(status(page)).toContainText('Offline');
  await card(page, 't1').getByRole('button', { name: 'Queue Truck 1' }).click();
  await expect(card(page, 't1')).toContainText('Hold this truck');
  await page.screenshot({ path: 'test-results/queued-laptop.png' });
  await page.close();

  const reopened = await context.newPage();
  await reopened.goto(world.url);
  await expect(reopened.getByRole('dialog')).toContainText('Truck 1 is waiting for a connection');
  await reopened.keyboard.press('Enter');
  await context.setOffline(false);
  await expect(card(reopened, 't1')).toContainText('Sent by Asha', { timeout: 15000 });
  expect(sent(world, 't1')).toBe(1);
});

test('a dispatch queued offline is refused when someone changed the load', async ({ world }) => {
  const asha = await world.device();
  await signIn(asha.page, 'Asha');
  await plan(asha.page, 'Canal Road School', 's1', '50', 't1');
  await stage(asha.page, 'Dispatch');
  await tick(asha.page, 't1');
  await expect(status(asha.page)).toHaveText('Synced');
  await asha.context.setOffline(true);
  await expect(status(asha.page)).toContainText('Offline');
  await card(asha.page, 't1').getByRole('button', { name: 'Queue Truck 1' }).click();

  const ravi = await world.device();
  await signIn(ravi.page, 'Ravi');
  await stage(ravi.page, 'Allocate');
  await ravi.page.getByRole('button', { name: 'Canal Road School' }).click();
  await field(ravi.page, 'alloc/s1/water').fill('35');
  await ravi.page.locator('.panel').getByRole('button', { name: 'Save' }).click();
  await expect(status(ravi.page)).toHaveText('Synced');

  await asha.context.setOffline(false);
  await expect(asha.page.getByRole('alert')).toContainText('the load changed before your dispatch arrived', { timeout: 15000 });
  await expect(card(asha.page, 't1')).toContainText('The load changed. Check again.');
  await expect(card(asha.page, 't1')).toContainText('35 water');
  expect(sent(world, 't1')).toBe(0);
});

test('two offline saves of one amount are both kept until someone chooses', async ({ world }) => {
  const asha = await world.device();
  const ravi = await world.device();
  for (const [d, who, amount] of [[asha, 'Asha', '50'], [ravi, 'Ravi', '35']] as const) {
    await signIn(d.page, who);
    await stage(d.page, 'Allocate');
    await d.page.getByRole('button', { name: 'Canal Road School' }).click();
    await expect(status(d.page)).toHaveText('Synced');
    await d.context.setOffline(true);
    await expect(status(d.page)).toContainText('Offline');
    await field(d.page, 'alloc/s1/water').fill(amount);
    await d.page.locator('.panel').getByRole('button', { name: 'Save' }).click();
  }
  await asha.context.setOffline(false);
  await ravi.context.setOffline(false);
  for (const d of [asha, ravi]) await expect(d.page.locator('.choose')).toContainText('Two people saved different values', { timeout: 15000 });
  await ravi.page.locator('.choose').getByRole('button', { name: /^50/ }).click();
  for (const d of [asha, ravi]) {
    await expect(d.page.locator('.choose')).toHaveCount(0);
    await expect(d.page.locator('tr.picked')).toContainText('50 / 90');
  }
});

test('work continues through a server outage', async ({ world }) => {
  const { page } = await world.device();
  await signIn(page, 'Asha');
  await stage(page, 'Allocate');
  await page.getByRole('button', { name: 'Canal Road School' }).click();
  await expect(status(page)).toHaveText('Synced');
  await offlineReady(page);
  await world.stop();
  await expect(status(page)).toContainText('Offline');
  await field(page, 'alloc/s1/water').fill('44');
  await page.reload();
  await page.keyboard.press('Enter');
  await expect(field(page, 'alloc/s1/water')).toHaveValue('44');
  await world.restart();
  await expect(status(page)).toHaveText('Synced', { timeout: 20000 });
});

test('a second tab waits, and can take over without losing work', async ({ world }) => {
  const { context, page } = await world.device();
  await signIn(page, 'Asha');
  await stage(page, 'Allocate');
  await page.getByRole('button', { name: 'Canal Road School' }).click();
  await field(page, 'note/s1').fill('carry me over');
  const second = await context.newPage();
  await second.goto(world.url);
  await second.getByRole('button', { name: 'Use Waypoint here' }).click();
  await expect(second.getByRole('dialog')).toContainText('carry me over');
  await expect(page.locator('body')).toContainText('open in another tab');
});

/** Read the QR from a picture of the screen, as a camera would. */
async function scan(page: Page): Promise<string> {
  const { data, width, height } = PNG.sync.read(await page.locator('.qr').screenshot());
  return jsQR(new Uint8ClampedArray(data), width, height)?.data ?? '';
}
async function knownTablet(world: World) {
  const tablet = await world.device({ width: 768, height: 1024 });
  await signIn(tablet.page, 'Asha');
  await expect(status(tablet.page)).toHaveText('Synced');
  await offlineReady(tablet.page);
  await tablet.context.setOffline(true);
  return tablet;
}
async function strandedLaptop(world: World) {
  const laptop = await world.device();
  await signIn(laptop.page, 'Asha');
  await stage(laptop.page, 'Allocate');
  await laptop.page.getByRole('button', { name: 'Market Yard' }).click();
  await expect(status(laptop.page)).toHaveText('Synced');
  await laptop.context.setOffline(true);
  await expect(status(laptop.page)).toContainText('Offline');
  await field(laptop.page, 'alloc/s3/water').fill('120');
  await laptop.page.getByRole('button', { name: 'Menu' }).click();
  await laptop.page.getByRole('button', { name: 'Carry', exact: true }).click();
  await laptop.page.getByRole('button', { name: 'Make a carry code' }).click();
  return { ...laptop, code: await laptop.page.getByTestId('code').innerText() };
}

test('scanning the QR moves offline work to an offline tablet', async ({ world }) => {
  const tablet = await knownTablet(world);
  const laptop = await strandedLaptop(world);
  await laptop.page.screenshot({ path: 'test-results/carry-laptop.png' });
  const link = await scan(laptop.page);
  expect(link).toContain(`${world.url}/#carry=`);
  expect(link).not.toContain(laptop.code);

  // A camera opens the link in a new tab, with no network.
  await tablet.page.close();
  const page = await tablet.context.newPage();
  await page.goto(link);
  await expect(page).toHaveURL(`${world.url}/`);
  await page.getByLabel('Code').fill('WRONG-CODES');
  await page.getByRole('button', { name: 'Bring it here' }).click();
  await expect(page.getByRole('alert')).toContainText('does not open this');
  await page.getByLabel('Code').fill(laptop.code.toLowerCase());
  await page.getByRole('button', { name: 'Bring it here' }).click();
  await expect(page.getByRole('dialog')).toContainText('on another Laptop');
  await expect(page.getByRole('dialog')).toContainText('Unsaved "120" is back');
  await expect(page.getByRole('dialog')).toContainText('checked against what you carried here');
  await page.screenshot({ path: 'test-results/carry-tablet.png' });
  await page.keyboard.press('Enter');
  await expect(field(page, 'alloc/s3/water')).toHaveValue('120');
  await expect(status(page)).toContainText('Offline');

  await page.reload();
  await page.keyboard.press('Enter');
  await expect(field(page, 'alloc/s3/water')).toHaveValue('120');
  await tablet.context.setOffline(false);
  await expect(status(page)).toHaveText('Synced', { timeout: 15000 });
  await expect(field(page, 'alloc/s3/water')).toHaveValue('120');
});

test('the file moves offline work when a QR cannot', async ({ world }) => {
  const tablet = await knownTablet(world);
  const laptop = await strandedLaptop(world);
  const downloading = laptop.page.waitForEvent('download');
  await laptop.page.getByRole('link', { name: 'Save file' }).click();
  const path = await (await downloading).path();
  await tablet.page.getByRole('button', { name: 'Menu' }).click();
  await tablet.page.getByRole('button', { name: 'Carry', exact: true }).click();
  await tablet.page.getByRole('button', { name: 'Bring work here instead' }).click();
  await tablet.page.getByLabel('The file from the other device').setInputFiles(path);
  await tablet.page.getByLabel('Code').fill(laptop.code);
  await tablet.page.getByRole('button', { name: 'Bring it here' }).click();
  await expect(tablet.page.getByRole('dialog')).toContainText('Unsaved "120" is back');
  await tablet.page.keyboard.press('Enter');
  await expect(field(tablet.page, 'alloc/s3/water')).toBeFocused();
  await expect(field(tablet.page, 'alloc/s3/water')).toHaveValue('120');
});
test('too much work for a QR falls back to the file', async ({ world }) => {
  const { context, page } = await world.device();
  await signIn(page, 'Asha');
  await stage(page, 'Allocate');
  await page.getByRole('button', { name: 'Market Yard' }).click();
  await context.setOffline(true);
  await field(page, 'note/s3').fill(randomBytes(1400).toString('base64'));
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Carry', exact: true }).click();
  await page.getByRole('button', { name: 'Make a carry code' }).click();
  await expect(page.getByRole('dialog')).toContainText('too much for a QR code');
  await expect(page.getByRole('link', { name: 'Save file' })).toBeVisible();
  await expect(page.locator('.qr')).toHaveCount(0);
});

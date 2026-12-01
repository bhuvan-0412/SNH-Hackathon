// @vitest-environment node
import 'fake-indexeddb/auto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Replica } from '../src/client/replica.ts';
import { buildReceipt, draftOf } from '../src/shared/resume.ts';
import { startServer } from '../src/server/server.ts';

let server: Awaited<ReturnType<typeof startServer>>;
let open: Replica[] = [];
let run = 0;
const until = (check: () => unknown) => vi.waitFor(() => { if (!check()) throw new Error('not yet'); }, { timeout: 4000 });

beforeEach(async () => { run++; server = await startServer({ dbPath: ':memory:', port: 0 }); });
afterEach(async () => {
  await Promise.all(open.map((r) => r.stop()));
  open = [];
  await server.stop();
});

async function device(user: string, label: string, url = `ws://localhost:${server.port}/sync`) {
  const token = server.store.signIn(user)!;
  const r = new Replica({ user, token, deviceId: `${label}-${run}`, label }, url);
  open.push(r);
  await r.open();
  return r;
}
const close = async (r: Replica) => { open = open.filter((x) => x !== r); await r.stop(); };
const KEY = 'alloc/s3/water';
const settled = (...rs: Replica[]) => until(() => rs.every((r) => r.pending === 0));

test('work in progress on a laptop resumes on a tablet', async () => {
  const laptop = await device('Asha', 'Laptop');
  laptop.setPlace({ stage: 'Allocate', shelter: 's3', focus: KEY });
  laptop.setDraft(KEY, '12');
  laptop.setDraft(KEY, '120');
  await settled(laptop);
  await close(laptop);
  const tablet = await device('Asha', 'Tablet');
  expect(tablet.place).toMatchObject({ stage: 'Allocate', shelter: 's3', focus: KEY });
  expect(draftOf(tablet.view, KEY)?.text).toBe('120');
  const receipt = buildReceipt(tablet.view, { role: tablet.role, layout: 'sheet' })!;
  expect(receipt.fromDevice).toBe('Laptop');
  expect(receipt.lines.find((l) => l.what === 'Market Yard')?.verdict).toBe('adapted');
});

test('typing that never reached the network survives a crash on the same device', async () => {
  const nowhere = 'ws://localhost:9/sync';
  const before = await device('Asha', 'Laptop', nowhere);
  before.setDraft(KEY, '77');
  await close(before);
  const after = await device('Asha', 'Laptop', nowhere);
  expect(draftOf(after.view, KEY)?.text).toBe('77');
  expect(after.pending).toBe(1);
  await close(after);
  const online = await device('Asha', 'Laptop');
  await settled(online);
  expect(draftOf(online.view, KEY)?.text).toBe('77');
}, 15000);

test('two saves of the same old value keep both, on every device, until someone chooses', async () => {
  const a = await device('Asha', 'Laptop');
  const r = await device('Ravi', 'Phone');
  a.setDraft(KEY, '100');
  r.save(KEY, 80);
  await until(() => a.view[KEY]);
  a.save(KEY, 100);
  await settled(a, r);
  await until(() => r.view[KEY]!.rivals.length === 1);
  for (const x of [a, r]) {
    expect([x.view[KEY]!.current.value, ...x.view[KEY]!.rivals.map((o) => o.value)]).toEqual([80, 100]);
  }
  r.settle(KEY, 100);
  await until(() => [a, r].every((x) => x.view[KEY]!.rivals.length === 0 && x.view[KEY]!.current.value === 100));
});

test('a save refused for permission becomes an unsaved draft again', async () => {
  const lead = await device('Asha', 'Laptop');
  const ravi = await device('Ravi', 'Phone');
  lead.setRole('Ravi', 'viewer');
  await until(() => ravi.role === 'viewer');
  ravi.setDraft(KEY, '60');
  ravi.save(KEY, 60);
  await until(() => ravi.refused.length === 1);
  await settled(ravi);
  expect(ravi.view[KEY]).toBeUndefined();
  expect(draftOf(ravi.view, KEY)?.text).toBe('60');
});

test('coalesced keystrokes after a send do not conflict with themselves', async () => {
  const a = await device('Asha', 'Laptop');
  for (const text of ['1', '12', '123']) {
    a.setDraft(KEY, text);
    await new Promise((r) => setTimeout(r, 260));
  }
  a.save(KEY, 123);
  await settled(a);
  expect(a.view[KEY]!.current.value).toBe(123);
  expect(a.view[`draft/${KEY}`]).toMatchObject({ current: { value: null }, rivals: [] });
});

test('work done while the server is away syncs exactly once when it returns', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'waypoint-'));
  await server.stop();
  server = await startServer({ dbPath: join(dir, 'log.db'), port: 0 });
  const port = server.port;
  const a = await device('Asha', 'Laptop');
  a.save(KEY, 41);
  await settled(a);
  await server.stop();
  await until(() => !a.online);
  a.save(KEY, 42);
  expect(a.pending).toBe(1);
  server = await startServer({ dbPath: join(dir, 'log.db'), port });
  await settled(a);
  expect(a.view[KEY]!.current.value).toBe(42);
  expect(a.view[KEY]!.rivals).toEqual([]);
  expect(server.store.head()).toBe(2);
}, 15000);

test('reopening a synced device does not send its saves again', async () => {
  const a = await device('Asha', 'Laptop');
  a.save(KEY, 5);
  await settled(a);
  await close(a);
  const again = await device('Asha', 'Laptop');
  expect(again.view[KEY]!.current.value).toBe(5);
  expect(server.store.head()).toBe(1);
});

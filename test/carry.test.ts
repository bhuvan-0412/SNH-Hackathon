// @vitest-environment node
import 'fake-indexeddb/auto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Replica } from '../src/client/replica.ts';
import { sentManifest } from '../src/shared/dispatch.ts';
import type { Op } from '../src/shared/ops.ts';
import { draftOf } from '../src/shared/resume.ts';
import { startServer } from '../src/server/server.ts';

const NOWHERE = 'ws://localhost:9/sync';
const KEY = 'alloc/s1/water';
let server: Awaited<ReturnType<typeof startServer>>;
let open: Replica[] = [];
let run = 0;
const until = (check: () => unknown) => vi.waitFor(() => { if (!check()) throw new Error('not yet'); }, { timeout: 8000 });
const settled = (...rs: Replica[]) => until(() => rs.every((r) => r.online && r.pending === 0));

beforeEach(async () => {
  run++;
  server = await startServer({ dbPath: join(mkdtempSync(join(tmpdir(), 'waypoint-')), 'log.db'), port: 0 });
});
afterEach(async () => {
  await Promise.all(open.map((r) => r.stop()));
  open = [];
  await server.stop();
});
const close = async (r: Replica) => { open = open.filter((x) => x !== r); await r.stop(); };
/** Reopening with the same label is the same device, with or without a network. */
async function device(label: string, online: boolean, user = 'Asha') {
  const url = online ? `ws://localhost:${server.port}/sync` : NOWHERE;
  const r = new Replica({ user, token: server.store.signIn(user)!, deviceId: `c${run}-${label}`, label }, url);
  open.push(r);
  await r.open();
  return r;
}
async function seen(label: string, setup?: (r: Replica) => void) {
  const r = await device(label, true);
  setup?.(r);
  await settled(r);
  await close(r);
}
const count = (id: string) => server.store.since(0, 'Asha').filter((o: Op) => o.id === id).length;
const plan = (r: Replica) => { r.save(KEY, 50); r.save('route/s1', 't1'); };

test('edits made offline reach a tablet that is also offline', async () => {
  await seen('Tablet');
  await seen('Laptop', plan);
  const laptop = await device('Laptop', false);
  laptop.setPlace({ stage: 'Allocate', shelter: 's1', focus: KEY });
  laptop.setDraft(KEY, '65');
  const capsule = await laptop.pack();

  const tablet = await device('Tablet', false);
  expect(tablet.view[KEY]).toBeUndefined(); // it has never heard of the plan
  const receipt = await tablet.unpack(capsule);
  expect(receipt?.fromDevice).toBe('Laptop');
  expect(tablet.place).toMatchObject({ stage: 'Allocate', shelter: 's1', focus: KEY });
  expect(tablet.view[KEY]).toMatchObject({ current: { value: 50 }, rivals: [] });
  expect(draftOf(tablet.view, KEY)?.text).toBe('65');
  expect(tablet.online).toBe(false);
}, 20000);

test('carried work survives the tablet restarting offline', async () => {
  await seen('Laptop', plan);
  await seen('Tablet');
  const laptop = await device('Laptop', false);
  laptop.setPlace({ stage: 'Allocate' });
  laptop.save(KEY, 70);
  const first = await device('Tablet', false);
  await first.unpack(await laptop.pack());
  await close(first);
  const again = await device('Tablet', false);
  expect(again.view[KEY]!.current.value).toBe(70);
  expect(again.place.stage).toBe('Allocate');
}, 20000);

for (const order of [['Tablet', 'Laptop'], ['Laptop', 'Tablet']]) {
  test(`every edit lands once when the ${order[0]} reconnects first`, async () => {
    await seen('Tablet');
    await seen('Laptop', plan);
    const laptop = await device('Laptop', false);
    laptop.save(KEY, 70);
    const tablet = await device('Tablet', false);
    const capsule = await laptop.pack();
    await tablet.unpack(capsule);
    tablet.save(KEY, 75); // carries on from the laptop's 70
    await close(laptop);
    await close(tablet);
    for (const label of order) {
      const r = await device(label, true);
      await settled(r);
    }
    for (const o of capsule.ops) expect(count(o.id)).toBe(1);
    for (const r of open) await until(() => r.view[KEY]!.current.value === 75 && r.view[KEY]!.rivals.length === 0);
  }, 30000);
}

test('edits made on both after carrying are a conflict, not a loss', async () => {
  await seen('Tablet');
  await seen('Laptop', plan);
  const laptop = await device('Laptop', false);
  laptop.save(KEY, 70);
  const tablet = await device('Tablet', false);
  await tablet.unpack(await laptop.pack());
  laptop.save(KEY, 71);
  tablet.save(KEY, 75);
  await close(laptop);
  await close(tablet);
  const a = await device('Tablet', true);
  await settled(a);
  const b = await device('Laptop', true);
  await settled(b);
  await until(() => a.view[KEY]!.rivals.length === 1);
  expect([a.view[KEY]!.current.value, a.view[KEY]!.rivals[0]!.value]).toEqual([75, 71]);
}, 30000);

test('typing after packing does not rewrite what was packed', async () => {
  await seen('Laptop');
  const laptop = await device('Laptop', false);
  laptop.setDraft(KEY, '1');
  const capsule = await laptop.pack();
  laptop.setDraft(KEY, '12');
  expect(laptop.pending).toBe(capsule.ops.length + 1);
}, 20000);

test('a packed dispatch can no longer be cancelled, and leaves once', async () => {
  await seen('Laptop', plan);
  await seen('Tablet');
  const laptop = await device('Laptop', false);
  laptop.dispatch('t1');
  expect(laptop.canCancel('t1')).toBe(true);
  const capsule = await laptop.pack();
  expect(laptop.cancelDispatch('t1')).toBe(false);
  const tablet = await device('Tablet', false);
  await tablet.unpack(capsule);
  expect(tablet.queued).toEqual(['t1']);
  expect(tablet.canCancel('t1')).toBe(false);
  await close(laptop);
  await close(tablet);
  for (const label of ['Tablet', 'Laptop']) {
    const r = await device(label, true);
    await settled(r);
    expect(r.refused).toEqual([]);
  }
  expect(server.store.since(0, 'Asha').filter((o) => o.key === 'sent/t1')).toHaveLength(1);
}, 30000);

test('a carried dispatch refused from one device stays refused from the other', async () => {
  await seen('Laptop', plan);
  await seen('Tablet');
  const laptop = await device('Laptop', false);
  laptop.dispatch('t1');
  const tablet = await device('Tablet', false);
  await tablet.unpack(await laptop.pack());
  await close(laptop);
  await close(tablet);

  const change = (id: string, value: number) => {
    const saw = server.store.since(0, 'Ravi').filter((o) => o.key === KEY).at(-1)!.id;
    expect(server.store.append({ id, key: KEY, value, saw, at: 1 }, 'Ravi', 'Phone').kind).toBe('logged');
  };
  change('ravi-lowers-it', 30);
  const t = await device('Tablet', true);
  await settled(t);
  expect(t.refused.map((r) => r.reason)).toEqual(['plan-changed']);
  // The load goes back to exactly what was packed. The old request must still not go out.
  change('ravi-restores-it', 50);
  const l = await device('Laptop', true);
  await settled(l);
  expect(l.refused.map((r) => r.reason)).toEqual(['plan-changed']);
  expect(sentManifest(l.view, 't1')).toBeNull();
}, 30000);

test('what was carried gives way to the server as soon as it answers', async () => {
  await seen('Laptop', plan);
  await seen('Tablet');
  const laptop = await device('Laptop', false);
  laptop.save('note/s1', 'x');
  const capsule = await laptop.pack();
  // A wrong picture of the plan must not outlive the first contact with the server.
  capsule.cursor += 1000;
  capsule.fields['alloc/s2/water'] = { current: { ...capsule.ops[0]!, id: 'made-up-op', key: 'alloc/s2/water', value: 999 }, rivals: [] };
  const tablet = await device('Tablet', false);
  await tablet.unpack(capsule);
  expect(tablet.view['alloc/s2/water']!.current.value).toBe(999);
  await close(tablet);
  const online = await device('Tablet', true);
  await settled(online);
  expect(online.view['alloc/s2/water']).toBeUndefined();
  expect(online.view['note/s1']!.current.value).toBe('x');
}, 30000);

test('it refuses another person, its own device, and the same work twice', async () => {
  await seen('Laptop', plan);
  await seen('Tablet');
  const laptop = await device('Laptop', false);
  laptop.save(KEY, 1);
  const capsule = await laptop.pack();
  const ravi = await device('Phone', true, 'Ravi');
  await expect(ravi.unpack(capsule)).rejects.toThrow("Asha's work");
  await expect(laptop.unpack(capsule)).rejects.toThrow('already here');
  const tablet = await device('Tablet', false);
  await tablet.unpack(capsule);
  await expect(tablet.unpack(capsule)).rejects.toThrow('already been brought');
}, 20000);

test('bringing in work the server already has changes nothing', async () => {
  await seen('Laptop', plan);
  const laptop = await device('Laptop', false);
  laptop.save(KEY, 70);
  const capsule = await laptop.pack();
  await close(laptop);
  await seen('Laptop'); // it got through by itself
  const tablet = await device('Tablet', true);
  tablet.save(KEY, 80);
  await settled(tablet);
  await tablet.unpack(capsule);
  await settled(tablet);
  expect(tablet.view[KEY]).toMatchObject({ current: { value: 80 }, rivals: [] });
}, 20000);

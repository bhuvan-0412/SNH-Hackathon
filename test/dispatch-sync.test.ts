// @vitest-environment node
import 'fake-indexeddb/auto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Replica } from '../src/client/replica.ts';
import { sentManifest, stockAfterSent } from '../src/shared/dispatch.ts';
import { draftOf } from '../src/shared/resume.ts';
import { startServer } from '../src/server/server.ts';

let server: Awaited<ReturnType<typeof startServer>>;
let dbPath = '';
let open: Replica[] = [];
let run = 0;
const until = (check: () => unknown) => vi.waitFor(() => { if (!check()) throw new Error('not yet'); }, { timeout: 8000 });
const settled = (...rs: Replica[]) => until(() => rs.every((r) => r.pending === 0));

beforeEach(async () => {
  dbPath = join(mkdtempSync(join(tmpdir(), 'waypoint-')), 'log.db');
  run++;
  server = await startServer({ dbPath, port: 0 });
});
afterEach(async () => {
  await Promise.all(open.map((r) => r.stop()));
  open = [];
  await server.stop();
});
async function device(user: string, label: string) {
  const r = new Replica({ user, token: server.store.signIn(user)!, deviceId: `d${run}-${label}`, label }, `ws://localhost:${server.port}/sync`);
  open.push(r);
  await r.open();
  return r;
}
async function withPlan() {
  const a = await device('Asha', 'Laptop');
  a.save('alloc/s1/water', 50);
  a.save('route/s1', 't1');
  await settled(a);
  return a;
}
const sentCount = () => server.store.since(0, 'Asha').filter((o) => o.key === 'sent/t1').length;
async function outage(a: Replica, during: () => void) {
  const { port } = server;
  await server.stop();
  await until(() => !a.online);
  during();
  server = await startServer({ dbPath, port });
}

test('two devices sending the same truck at once send it once', async () => {
  const a = await withPlan();
  const r = await device('Ravi', 'Phone');
  a.dispatch('t1');
  r.dispatch('t1');
  await settled(a, r);
  expect(sentCount()).toBe(1);
  expect([...a.refused, ...r.refused].map((x) => x.reason)).toEqual(['already-sent']);
  expect(sentManifest(a.view, 't1')).toEqual(sentManifest(r.view, 't1'));
  expect(stockAfterSent(r.view, 'water')).toBe(350);
});

test('a dispatch made offline is queued, then sent once when back', async () => {
  const a = await withPlan();
  await outage(a, () => {
    a.dispatch('t1');
    expect(a.queued).toEqual(['t1']);
  });
  await settled(a);
  expect(a.queued).toEqual([]);
  expect(sentCount()).toBe(1);
}, 20000);

test('a dispatch queued offline is refused if the plan moved on', async () => {
  const a = await withPlan();
  await outage(a, () => a.dispatch('t1'));
  // The plan changes before the queued dispatch gets back to the server.
  const current = server.store.since(0, 'Ravi').find((o) => o.key === 'alloc/s1/water')!;
  server.store.append({ id: 'ravi-change-1', key: 'alloc/s1/water', value: 30, saw: current.id, at: 1 }, 'Ravi', 'Phone');
  await until(() => a.refused.length === 1);
  expect(a.refused[0]!.reason).toBe('plan-changed');
  expect(sentManifest(a.view, 't1')).toBeNull();
  expect(sentCount()).toBe(0);
}, 20000);

test('a queued dispatch can be cancelled before it has ever been offered', async () => {
  const a = await withPlan();
  await outage(a, () => {
    a.dispatch('t1');
    expect(a.cancelDispatch('t1')).toBe(true);
    expect(a.queued).toEqual([]);
  });
  await until(() => a.online);
  await settled(a);
  expect(sentCount()).toBe(0);
}, 20000);

test('an edit that arrives after the truck left is refused and kept as text', async () => {
  const a = await withPlan();
  const r = await device('Ravi', 'Phone');
  r.setDraft('alloc/s1/water', '40');
  await settled(r);
  // Logged directly, so Ravi's phone has not heard about it when Ravi presses save.
  const left = server.store.append({ id: 'asha-sends-t1', key: 'sent/t1', saw: null, at: 1,
    value: [{ shelter: 's1', water: 50, food: 0, medical: 0 }] }, 'Asha', 'Laptop');
  expect(left.kind).toBe('logged');
  r.save('alloc/s1/water', 40);
  await settled(a, r);
  expect(r.refused.map((x) => x.reason)).toEqual(['truck-left']);
  expect(r.view['alloc/s1/water']!.current.value).toBe(50);
  expect(draftOf(r.view, 'alloc/s1/water')?.text).toBe('40');
});

test('a half-finished dispatch resumes on another device', async () => {
  const a = await withPlan();
  a.save('alloc/s2/food', 10);
  a.save('route/s2', 't2');
  a.tick('t2', 'loaded', true);
  a.dispatch('t1');
  await settled(a);
  const tablet = await device('Asha', 'Tablet');
  const lines = tablet.receipt('sheet')?.lines ?? [];
  expect(sentManifest(tablet.view, 't1')).not.toBeNull();
  expect(sentManifest(tablet.view, 't2')).toBeNull();
  expect(lines).toEqual([]); // no place was ever recorded, so there is nothing to resume to
  a.setPlace({ stage: 'Dispatch' });
  await settled(a);
  const phone = await device('Asha', 'Handset');
  const got = phone.receipt('sheet')!.lines.map((l) => [l.verdict, l.what]);
  expect(got).toContainEqual(['unfinished', 'Dispatch']);
  expect(got).toContainEqual(['exact', 'Truck 2: Loaded and counted']);
});

test('the server remembers what left after a restart', async () => {
  const a = await withPlan();
  a.dispatch('t1');
  await settled(a);
  await server.stop();
  server = await startServer({ dbPath, port: 0 });
  const again = server.store.append(
    { id: 'again-again', key: 'sent/t1', value: [{ shelter: 's1', water: 50, food: 0, medical: 0 }], saw: null, at: 1 }, 'Ravi', 'Phone');
  expect(again).toEqual({ kind: 'rejected', reason: 'already-sent' });
});

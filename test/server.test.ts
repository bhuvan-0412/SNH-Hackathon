// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { Json, Op } from '../src/shared/ops.ts';
import type { ToClient, ToServer } from '../src/shared/protocol.ts';
import { startServer } from '../src/server/server.ts';

let server: Awaited<ReturnType<typeof startServer>>;
beforeEach(async () => { server = await startServer({ dbPath: ':memory:', port: 0 }); });
afterEach(() => server.stop());

let n = 0;
const op = (key: string, value: Json, more: Partial<Op> = {}): Op =>
  ({ id: `op-test-${++n}`, key, value, saw: null, at: 1000 + n, user: 'forged', device: 'forged', ...more });

async function connect(user: string, label: string, after = 0, space = '') {
  const token = space ? await signIn(user, space) : server.store.signIn(user);
  const ws = new WebSocket(`ws://localhost:${server.port}/sync${space ? `?space=${space}` : ''}`);
  const got: ToClient[] = [];
  ws.on('message', (d) => got.push(JSON.parse(String(d))));
  await new Promise((r) => ws.once('open', r));
  const send = (m: ToServer) => ws.send(JSON.stringify(m));
  const wait = async <T extends ToClient['t']>(t: T, where: (m: any) => boolean = () => true) =>
    vi.waitFor(() => {
      const m = got.find((x) => x.t === t && where(x));
      if (!m) throw new Error(`no ${t}`);
      return m as Extract<ToClient, { t: T }>;
    });
  send({ t: 'hello', token: token ?? 'bad', deviceId: `${user}-${label}`, label, after });
  return { ws, got, send, wait };
}

async function signIn(user: string, space: string): Promise<string | null> {
  const res = await fetch(`http://localhost:${server.port}/api/sign-in`, { method: 'POST', body: JSON.stringify({ user, space }) });
  return res.ok ? ((await res.json()) as { token: string }).token : null;
}

test('sandboxes are separate plans that never see each other', async () => {
  const a = await connect('Asha', 'Laptop', 0, 'sandboxa');
  const b = await connect('Ravi', 'Phone', 0, 'sandboxb');
  const c = await connect('Ravi', 'Tablet', 0, 'sandboxa');
  const main = await connect('Ravi', 'Desk');
  for (const x of [a, b, c, main]) await x.wait('welcome');
  a.send({ t: 'push', ops: [op('alloc/s1/water', 50)] });
  await c.wait('ops');
  await new Promise((r) => setTimeout(r, 100));
  expect(b.got.some((m) => m.t === 'ops')).toBe(false);
  expect(main.got.some((m) => m.t === 'ops')).toBe(false);
  // A token from one sandbox does not open another, and a bad sandbox name opens nothing.
  expect(await signIn('Asha', 'no')).toBe(null);
  const token = await signIn('Asha', 'sandboxa');
  const ws = new WebSocket(`ws://localhost:${server.port}/sync?space=sandboxb`);
  const got: ToClient[] = [];
  ws.on('message', (d) => got.push(JSON.parse(String(d))));
  await new Promise((r) => ws.once('open', r));
  ws.send(JSON.stringify({ t: 'hello', token, deviceId: 'x-1', label: 'X', after: 0 }));
  await vi.waitFor(() => expect(got[0]?.t).toBe('denied'));
  for (const x of [a, b, c, main]) x.ws.close();
});

test('an edit reaches the other person, stamped with its real author', async () => {
  const a = await connect('Asha', 'Laptop');
  const b = await connect('Ravi', 'Phone');
  await b.wait('welcome');
  a.send({ t: 'push', ops: [op('alloc/s1/water', 50)] });
  const { ops } = await b.wait('ops');
  expect(ops[0]).toMatchObject({ value: 50, user: 'Asha', device: 'Laptop' });
});

test('drafts and place reach your own devices and nobody else', async () => {
  const laptop = await connect('Asha', 'Laptop');
  const tablet = await connect('Asha', 'Tablet');
  const ravi = await connect('Ravi', 'Phone');
  await Promise.all([tablet.wait('welcome'), ravi.wait('welcome')]);
  laptop.send({ t: 'push', ops: [op('draft/note/s1', { text: 'secret', base: null }), op('note/s1', 'public')] });
  expect((await tablet.wait('ops')).ops).toHaveLength(2);
  expect((await ravi.wait('ops')).ops.map((o) => o.key)).toEqual(['note/s1']);
  const later = await connect('Ravi', 'Desktop');
  expect((await later.wait('welcome')).ops.map((o) => o.key)).toEqual(['note/s1']);
});

test('sending an op twice logs it once and acknowledges the repeat', async () => {
  const a = await connect('Asha', 'Laptop');
  const o = op('alloc/s1/water', 50);
  a.send({ t: 'push', ops: [o] });
  a.send({ t: 'push', ops: [o] });
  expect((await a.wait('ack')).ids).toEqual([o.id]);
  expect(server.store.head()).toBe(1);
});

test('a reconnecting device gets only what it missed', async () => {
  const a = await connect('Asha', 'Laptop');
  a.send({ t: 'push', ops: [op('alloc/s1/water', 1), op('alloc/s2/water', 2)] });
  await a.wait('ops');
  const b = await connect('Asha', 'Tablet', 1);
  expect((await b.wait('welcome')).ops.map((o) => o.seq)).toEqual([2]);
});

test('revoking a planner stops their next save but still keeps their drafts', async () => {
  const lead = await connect('Asha', 'Laptop');
  const ravi = await connect('Ravi', 'Phone');
  await ravi.wait('welcome');
  lead.send({ t: 'setRole', user: 'Ravi', role: 'viewer' });
  await ravi.wait('members', (m) => m.role === 'viewer');
  const save = op('alloc/s1/water', 9);
  const draft = op('draft/alloc/s1/water', { text: '9', base: null });
  ravi.send({ t: 'push', ops: [save, draft] });
  expect(await ravi.wait('reject')).toEqual({ t: 'reject', id: save.id, reason: 'permission' });
  expect((await ravi.wait('ops')).ops.map((o) => o.id)).toEqual([draft.id]);
});

test('a planner cannot change roles', () => {
  expect(server.store.setRole('Ravi', 'Ravi', 'lead')).toBe(false);
  expect(server.store.setRole('Ravi', 'Asha', 'viewer')).toBe(false);
});

test('badly formed ops are refused', () => {
  const bad = [
    op('__proto__', 1), op('alloc/s9/water', 1), op('alloc/s1/water', -1), op('alloc/s1/water', '5'),
    op('alloc/s1/water', 5, { id: 'x' }), op('place/here', { stage: 'Nowhere' }), null, 'text',
  ];
  for (const o of bad) expect(server.store.append(o, 'Asha', 'Laptop')).toEqual({ kind: 'rejected', reason: 'invalid' });
});

test('one person cannot claim an id another person used', () => {
  const o = op('alloc/s1/water', 5);
  server.store.append(o, 'Asha', 'Laptop');
  expect(server.store.append(o, 'Ravi', 'Phone').kind).toBe('rejected');
});

test('a clock far in the future is pulled back', () => {
  const r = server.store.append(op('alloc/s1/water', 5, { at: 9e15 }), 'Asha', 'Laptop', 1000);
  expect(r.kind === 'logged' && r.op.at).toBe(61_000);
});

test('an unknown token is refused', async () => {
  const x = await connect('Mallory', 'Phone');
  await x.wait('denied');
});

test('a device that vanishes is flagged; one that says bye is not', async () => {
  const tablet = await connect('Asha', 'Tablet');
  const laptop = await connect('Asha', 'Laptop');
  const phone = await connect('Asha', 'Phone');
  await Promise.all([laptop.wait('welcome'), phone.wait('welcome')]);
  phone.send({ t: 'bye' });
  phone.ws.close();
  laptop.ws.terminate();
  const find = (m: any, label: string) => m.devices.find((d: any) => d.label === label);
  const { devices } = await tablet.wait('devices', (m) =>
    find(m, 'Laptop')?.online === false && find(m, 'Phone')?.online === false);
  expect(find({ devices }, 'Laptop').clean).toBe(false);
  expect(find({ devices }, 'Phone').clean).toBe(true);
});

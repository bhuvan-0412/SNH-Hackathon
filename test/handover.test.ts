// @vitest-environment node
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Replica } from '../src/client/replica.ts';
import { draftOf } from '../src/shared/resume.ts';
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

async function device(user: string, label: string) {
  const token = server.store.signIn(user)!;
  const r = new Replica({ user, token, deviceId: `${user}-${label}-${run}`, label }, `ws://localhost:${server.port}/sync`);
  open.push(r);
  await r.open();
  return r;
}
const KEY = 'alloc/s3/water';
const NOTE = 'note/s3';
const settled = (...rs: Replica[]) => until(() => rs.every((r) => r.pending === 0));

test('a shift handover moves place and unsaved work to a teammate, checked against the present', async () => {
  const asha = await device('Asha', 'Tablet');
  const ravi = await device('Ravi', 'Phone');
  asha.setPlace({ stage: 'Allocate', shelter: 's3', focus: KEY, layout: 'side' });
  asha.setDraft(KEY, '120');
  asha.setDraft(NOTE, 'North gate only.');
  ravi.setDraft('alloc/s3/food', '5');
  await settled(asha, ravi);
  // Someone saves over the water figure after Asha started typing.
  ravi.save(KEY, 80);
  ravi.setDraft(NOTE, 'Ravi was here');
  await settled(ravi);
  await until(() => asha.view[KEY]?.current.value === 80);

  asha.handOver('Ravi', 'Shift over. Market Yard next.');
  // Her unsaved work travels with the handover instead of staying behind.
  expect(draftOf(asha.view, KEY)).toBe(null);
  await settled(asha);
  await until(() => ravi.incoming.length === 1);

  const given = ravi.incoming[0]!;
  expect(given.value.note).toBe('Shift over. Market Yard next.');
  const receipt = ravi.handoverReceipt(given, 'sheet')!;
  const line = (what: string) => receipt.lines.find((l) => l.what === what);
  expect(line('Allocate stage')?.detail).toBe('The step Asha was at.');
  expect(line('Market Yard')?.verdict).toBe('adapted');
  expect(line('Water (crates) for Market Yard')).toMatchObject({ verdict: 'needs-you', detail: 'Ravi saved 80 while Asha\'s, "120", was unsaved.' });
  // Ravi's own typing on the note wins; he is told Asha's is not taken.
  expect(receipt.lines.filter((l) => l.what === 'Note for Market Yard').map((l) => l.verdict)).toContain('needs-you');

  ravi.takeOver(given, 'sheet');
  expect(ravi.place).toMatchObject({ stage: 'Allocate', shelter: 's3', layout: 'sheet' });
  expect(draftOf(ravi.view, KEY)?.text).toBe('120');
  expect(draftOf(ravi.view, NOTE)?.text).toBe('Ravi was here');
  expect(draftOf(ravi.view, 'alloc/s3/food')?.text).toBe('5');
  await settled(ravi);
  expect(ravi.incoming).toEqual([]);
  await until(() => asha.given?.taken?.user === 'Ravi');
});

test('a viewer can take a handover, but its unsaved work is withheld', async () => {
  const asha = await device('Asha', 'Laptop');
  const ravi = await device('Ravi', 'Phone');
  asha.setRole('Ravi', 'viewer');
  await until(() => ravi.role === 'viewer');
  asha.setPlace({ stage: 'Allocate', shelter: 's1' });
  asha.setDraft('alloc/s1/water', '60');
  asha.handOver('Ravi', '');
  await until(() => ravi.incoming.length === 1);
  const receipt = ravi.handoverReceipt(ravi.incoming[0]!, 'side')!;
  expect(receipt.lines.find((l) => l.what === 'Water (crates) for Canal Road School')).toMatchObject({
    verdict: 'withheld', detail: 'Asha\'s unsaved "60" is kept, but you do not have permission to save it.',
  });
});

test('nobody can take a handover meant for someone else, or hand work to themselves', async () => {
  const asha = await device('Asha', 'Laptop');
  const ravi = await device('Ravi', 'Phone');
  asha.setDraft(KEY, '9');
  asha.handOver('Asha', '');
  // Refused, so the unsaved work comes back.
  await until(() => asha.refused.length === 1);
  expect(draftOf(asha.view, KEY)?.text).toBe('9');
  ravi.handOver('Asha', 'for you');
  await settled(ravi);
  await until(() => asha.incoming.length === 1);
  // Ravi pretends to take his own handover to Asha.
  ravi.takeOver({ ...asha.incoming[0]! }, 'side');
  await until(() => ravi.refused.some((r) => r.op.key.startsWith('took/')));
  await settled(asha, ravi);
  expect(asha.incoming.length).toBe(1);
});

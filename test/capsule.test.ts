// @vitest-environment node
import { expect, test } from 'vitest';
import { fromText, newCode, seal, toText, unseal, type Capsule } from '../src/shared/capsule.ts';
import type { Op } from '../src/shared/ops.ts';

const op: Op = { id: 'op-number-1', key: 'alloc/s1/water', value: 5, saw: null, at: 1, user: 'Asha', device: 'Laptop' };
const capsule: Capsule = {
  id: 'capsule-1', user: 'Asha', deviceId: 'd1', label: 'Laptop', at: 1, ops: [op], cursor: 3,
  fields: { 'alloc/s1/water': { current: op, rivals: [] } },
};

test('it opens with its code, however the code is typed', async () => {
  const code = newCode();
  const sealed = await seal(capsule, code);
  expect(await unseal(sealed, code.toLowerCase().replace('-', ' '))).toEqual(capsule);
});
test('it survives the trip through a link', async () => {
  const sealed = await seal(capsule, 'ABCDE-FGHJK');
  expect(fromText(toText(sealed))).toEqual(sealed);
});
test('another code does not open it', async () =>
  expect(unseal(await seal(capsule, 'ABCDE-FGHJK'), 'ABCDE-FGHJM')).rejects.toThrow('does not open'));
test('changing any part of it stops it opening', async () => {
  const sealed = await seal(capsule, 'ABCDE-FGHJK');
  for (const i of [5, 25, 40, sealed.length - 1]) {
    const bad = sealed.slice();
    bad[i]! ^= 1;
    await expect(unseal(bad, 'ABCDE-FGHJK')).rejects.toThrow('does not open');
  }
});
test('nothing readable is left in the sealed form', async () => {
  const text = new TextDecoder('latin1').decode(await seal(capsule, 'ABCDE-FGHJK'));
  expect(text).not.toMatch(/Asha|alloc|Laptop/);
});
test('other files are refused', async () => {
  await expect(unseal(new Uint8Array(100), 'x')).rejects.toThrow('not carried');
  expect(() => fromText('***')).toThrow('incomplete');
});
test('contents that are not valid work are refused', async () => {
  const bad = [
    { ...capsule, ops: [{ ...op, key: 'alloc/s9/water' }] },
    { ...capsule, ops: [{ ...op, user: 'Ravi' }] },
    { ...capsule, fields: { '__proto__x': { current: op, rivals: [] } } },
    { ...capsule, fields: { 'alloc/s1/water': { current: op } } },
  ];
  for (const b of bad) await expect(unseal(await seal(b as Capsule, 'A'), 'A')).rejects.toThrow('cannot read');
});
test('a small file that unpacks to something huge is refused', async () => {
  const bomb = { ...capsule, label: 'x'.repeat(5_000_000) };
  await expect(unseal(await seal(bomb, 'A'), 'A')).rejects.toThrow('too large');
});

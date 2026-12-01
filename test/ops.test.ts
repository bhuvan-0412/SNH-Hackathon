import { expect, test } from 'vitest';
import { Clock, apply, fold, type Op } from '../src/shared/ops.ts';

const key = 'alloc/s1/water';
const op = (id: string, value: number, saw: string | null = null, more: Partial<Op> = {}): Op =>
  ({ id, key, value, saw, at: 1, user: 'asha', device: 'd', ...more });
const ids = (ops: Op[]) => {
  const f = fold(ops)[key]!;
  return [f.current.id, ...f.rivals.map((r) => r.id)];
};

test('an edit that saw the current value replaces it', () => {
  expect(ids([op('a', 1), op('b', 2, 'a')])).toEqual(['b']);
});
test('two edits of the same old value are both kept', () => {
  expect(ids([op('a', 1), op('b', 2, 'a'), op('c', 3, 'a')])).toEqual(['b', 'c']);
});
test('two people reaching the same value is not a conflict', () => {
  expect(ids([op('a', 1), op('b', 2, 'a'), op('c', 2, 'a')])).toEqual(['c']);
});
test('a chain of offline edits stays one rival', () => {
  expect(ids([op('a', 1), op('b', 2, 'a'), op('c', 3, 'a'), op('d', 4, 'c')])).toEqual(['b', 'd']);
});
test('settling removes only the values that person saw', () => {
  const ops = [op('a', 1), op('b', 2, 'a'), op('c', 3, 'a'), op('late', 9, 'a')];
  expect(ids([...ops, op('e', 3, 'b', { settles: ['b', 'c'] })])).toEqual(['e', 'late']);
});
test('applying the same op twice changes nothing', () => {
  const s = fold([op('a', 1), op('b', 2, 'a'), op('c', 3, 'a')]);
  expect(apply(s, op('c', 3, 'a'))).toEqual(s);
});
test('edits to different fields never conflict', () => {
  const s = fold([op('a', 1), op('b', 2, null, { key: 'alloc/s1/food' })]);
  expect(Object.values(s).every((f) => f.rivals.length === 0)).toBe(true);
});
test('the newest place wins whatever order places arrive in', () => {
  const p = (id: string, at: number) => op(id, at, null, { key: 'place/here', at });
  expect(fold([p('new', 9), p('old', 3)])['place/here']!.current.id).toBe('new');
});
test('the clock never goes backwards', () => {
  const c = new Clock();
  c.observe(100);
  expect([c.tick(50), c.tick(50), c.tick(500)]).toEqual([101, 102, 500]);
});

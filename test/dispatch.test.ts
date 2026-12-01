import { expect, test } from 'vitest';
import { checkState, dispatchProblem, isTooLate, manifestOf, plannedTrucks, stamp, unrouted } from '../src/shared/dispatch.ts';
import { fold, type Json, type Op } from '../src/shared/ops.ts';
import { buildReceipt } from '../src/shared/resume.ts';

let n = 0;
const op = (key: string, value: Json, saw: string | null = null): Op =>
  ({ id: `o${++n}`, key, value, saw, at: n, user: 'Asha', device: 'Laptop' });
const plan = [op('alloc/s1/water', 50), op('alloc/s1/food', 20), op('route/s1', 't1'), op('alloc/s2/water', 30), op('route/s2', 't2')];
const base = fold(plan);
const load = manifestOf(base, 't1');

test('a manifest is the routed shelters and their amounts', () =>
  expect(load).toEqual([{ shelter: 's1', water: 50, food: 20, medical: 0 }]));
test('an unchanged plan may leave', () => expect(dispatchProblem(base, 't1', load)).toBeNull());
test('a truck leaves once', () =>
  expect(dispatchProblem(fold([op('sent/t1', load as unknown as Json)], base), 't1', load)).toBe('already-sent'));
test('the first dispatch of a truck is the one that counts', () => {
  const first = op('sent/t1', load as unknown as Json);
  const second = op('sent/t1', [], first.id);
  expect(fold([first, second], base)['sent/t1']!.current.id).toBe(first.id);
});
test('a load that changed may not leave', () =>
  expect(dispatchProblem(fold([op('alloc/s1/water', 49, plan[0]!.id)], base), 't1', load)).toBe('plan-changed'));
test('an empty truck may not leave', () => expect(dispatchProblem(base, 't5', [])).toBe('plan-changed'));
test('an unsettled amount may not leave', () =>
  expect(dispatchProblem(fold([op('alloc/s1/water', 9)], base), 't1', load)).toBe('in-conflict'));
test('an unsettled route holds both trucks', () => {
  const s = fold([op('route/s1', 't2')], base);
  expect(dispatchProblem(s, 't1', load)).toBe('in-conflict');
  expect(dispatchProblem(s, 't2', manifestOf(s, 't2'))).toBe('in-conflict');
});
test('stock already sent is not available again', () => {
  const s = fold([op('stock/water', 70), op('sent/t1', load as unknown as Json)], base);
  expect(dispatchProblem(s, 't2', manifestOf(s, 't2'))).toBe('short-stock');
});
test('a sent load is locked, other plans are not', () => {
  const s = fold([op('sent/t1', load as unknown as Json)], base);
  expect(isTooLate(s, 'alloc/s1/water', 1)).toBe(true);
  expect(isTooLate(s, 'route/s1', 't3')).toBe(true);
  expect(isTooLate(s, 'route/s3', 't1')).toBe(true);
  expect(isTooLate(s, 'alloc/s2/water', 1)).toBe(false);
  expect(isTooLate(s, 'note/s1', 'x')).toBe(false);
});
test('a tick stops counting when the load under it changes', () => {
  const ticked = fold([op('draft/check/t1/loaded', stamp(load))], base);
  expect(checkState(ticked, 't1', 'loaded')).toBe('done');
  expect(checkState(fold([op('alloc/s1/food', 1, plan[1]!.id)], ticked), 't1', 'loaded')).toBe('outdated');
});
test('a load with no truck is reported', () => {
  const s = fold([op('alloc/s4/water', 5)], base);
  expect(unrouted(s).map((x) => x.id)).toEqual(['s4']);
  expect(plannedTrucks(s)).toEqual(['t1', 't2']);
});

const place = op('place/here', { stage: 'Dispatch', shelter: null, focus: null, layout: 'side', whatIf: null });
const lines = (ops: Op[], queued: string[] = []) =>
  buildReceipt(fold([place, ...ops], base), { role: 'planner', layout: 'side', queued })!.lines;
test('a half-finished dispatch says which truck is next', () =>
  expect(lines([op('sent/t1', load as unknown as Json)]).find((l) => l.verdict === 'unfinished')).toMatchObject({
    what: 'Dispatch', detail: '1 of 2 trucks sent. Continue with Truck 2.' }));
test('a dispatch waiting offline is not called sent', () => {
  const l = lines([op('sent/t1', load as unknown as Json)], ['t1']).find((x) => x.verdict === 'unfinished');
  expect(l?.detail).toBe('0 of 2 trucks sent. Truck 1 is waiting for a connection. Continue with Truck 2.');
});
test('Dispatch claims nothing about a shelter panel it does not have', () => {
  const at = op('place/here', { stage: 'Dispatch', shelter: 's2', focus: null, layout: 'side', whatIf: null });
  const r = buildReceipt(fold([at], base), { role: 'planner', layout: 'sheet' })!;
  expect(r.lines.map((l) => l.what)).toEqual(['Dispatch stage']);
});
test('a tick on a changed load needs the person', () => {
  const tick = op('draft/check/t1/loaded', stamp(load));
  expect(lines([tick]).find((l) => l.what.startsWith('Truck 1'))?.verdict).toBe('exact');
  expect(lines([tick, op('alloc/s1/food', 1, plan[1]!.id)]).find((l) => l.what.startsWith('Truck 1'))?.verdict).toBe('needs-you');
});
test('unsaved text for a load that has left is withheld', () => {
  const l = lines([op('draft/alloc/s1/water', { text: '9', base: plan[0]!.id }), op('sent/t1', load as unknown as Json)]);
  expect(l.find((x) => x.what.startsWith('Water'))?.verdict).toBe('withheld');
});

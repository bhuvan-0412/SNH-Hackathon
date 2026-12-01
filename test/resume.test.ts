import { expect, test } from 'vitest';
import { whatIfLeft } from '../src/shared/domain.ts';
import { fold, type Json, type Op } from '../src/shared/ops.ts';
import { buildReceipt, type Place } from '../src/shared/resume.ts';

let n = 0;
const op = (key: string, value: Json, more: Partial<Op> = {}): Op =>
  ({ id: `o${++n}`, key, value, saw: null, at: ++n, user: 'asha', device: 'Laptop', ...more });
const place = (more: Partial<Place> = {}): Op =>
  op('place/here', {
    stage: 'Allocate', shelter: 's3', focus: null, layout: 'side', whatIf: null, ...more,
  } as unknown as Json);
const tablet = { role: 'planner', layout: 'sheet' } as const;
const verdict = (ops: Op[], what: string, now: Parameters<typeof buildReceipt>[1] = tablet) =>
  buildReceipt(fold(ops), now)!.lines.find((l) => l.what.startsWith(what))?.verdict;

test('no place means nothing to resume', () => expect(buildReceipt({}, tablet)).toBeNull());
test('same layout is exact, another layout is adapted', () => {
  expect(verdict([place()], 'Market Yard')).toBe('adapted');
  expect(verdict([place()], 'Market Yard', { ...tablet, layout: 'side' })).toBe('exact');
});
test('a calculation is only exact while its inputs hold', () => {
  const whatIf = { item: 'water' as const, percent: 70, left: whatIfLeft('water', 70, 400) };
  expect(verdict([place({ whatIf })], 'What-if')).toBe('exact');
  expect(verdict([place({ whatIf }), op('stock/water', 320)], 'What-if')).toBe('recomputed');
});

const saved = op('alloc/s3/water', 100, { id: 'saved' });
const draft = op('draft/alloc/s3/water', { text: '120', base: 'saved' });
test('an unsaved value typed against the current value is exact', () =>
  expect(verdict([place(), saved, draft], 'Water')).toBe('exact'));
test('an unsaved value whose base has moved needs the person', () =>
  expect(verdict([place(), saved, draft, op('alloc/s3/water', 80, { saw: 'saved', user: 'ravi' })], 'Water')).toBe('needs-you'));
test('an unsaved value typed before anyone had saved one needs the person too', () =>
  expect(verdict([place(), op('draft/alloc/s3/water', { text: '5', base: null }), saved], 'Water')).toBe('needs-you'));
test('an unsaved value is kept but withheld once permission is gone', () =>
  expect(verdict([place(), saved, draft], 'Water', { ...tablet, role: 'viewer' })).toBe('withheld'));
test('different drafts on two devices need the person', () =>
  expect(verdict([place(), draft, op('draft/alloc/s3/water', { text: '9', base: 'saved' })], 'Water')).toBe('needs-you'));
test('a cleared draft leaves no line', () =>
  expect(verdict([place(), draft, op('draft/alloc/s3/water', null, { saw: draft.id })], 'Water')).toBeUndefined());

import { CHECKS, checkState, isLocked, plannedTrucks, sentManifest, TRUCKS, truckName, type Check } from './dispatch.ts';
import { DEFAULT_STOCK, ITEM_NAME, ITEMS, SHELTERS, canEdit, whatIfLeft } from './domain.ts';
import type { Item, Role, Stage } from './domain.ts';
import type { Json, Op, State } from './ops.ts';

/** Where a person was. Anchored to things on screen, never to pixels. */
export interface Place {
  stage: Stage;
  shelter: string | null;
  focus: string | null;
  layout: 'side' | 'sheet';
  whatIf: { item: Item; percent: number; left: number } | null;
  /** The exact device, because two laptops share a label. */
  device?: string;
}
/** Text typed but not saved, and the saved op it was typed against. */
export interface Draft { text: string; base: string | null }

export type Verdict = 'exact' | 'adapted' | 'recomputed' | 'needs-you' | 'withheld' | 'unfinished';
export interface ReceiptLine { verdict: Verdict; what: string; detail: string; shelter?: string }
export interface Receipt { fromDevice: string; fromId: string | null; at: number; lines: ReceiptLine[] }

export const stockOf = (state: State, item: Item): number => {
  const v = state[`stock/${item}`]?.current.value;
  return typeof v === 'number' ? v : DEFAULT_STOCK[item];
};
export const placeOf = (state: State): { place: Place; op: Op } | null => {
  const op = state['place/here']?.current;
  return op?.value ? { place: op.value as unknown as Place, op } : null;
};
export const draftOf = (state: State, key: string): Draft | null =>
  (state[`draft/${key}`]?.current.value ?? null) as Draft | null;

/** True when someone saved over the value this draft was typed against. */
export function baseMoved(state: State, key: string, draft: Draft): boolean {
  const saved = state[key];
  return !!saved && (saved.rivals.length > 0 || saved.current.id !== draft.base);
}

export function describeKey(key: string): string {
  const [kind, a, b] = key.split('/');
  if (kind === 'sent') return `Sending ${truckName(a!)}`;
  if (kind === 'stock') return `${ITEM_NAME[a as Item]} in stock`;
  const shelter = SHELTERS.find((s) => s.id === a)?.name ?? a;
  if (kind === 'route') return `Truck for ${shelter}`;
  return kind === 'note' ? `Note for ${shelter}` : `${ITEM_NAME[b as Item]} for ${shelter}`;
}
export const amount = (left: number) => (left < 0 ? `${-left} short` : `${left} left`);
export const show = (v: Json) => (v === null || v === '' ? 'nothing' : String(v));

/**
 * Reconstruct a person's place and check every part of it against the present.
 * Nothing is called "exact" unless it was compared with the current state.
 */
export function buildReceipt(
  state: State,
  now: { role: Role; layout: Place['layout']; queued?: string[] },
): Receipt | null {
  const here = placeOf(state);
  if (!here) return null;
  const { place, op } = here;
  const lines: ReceiptLine[] = [];
  const shelter = SHELTERS.find((s) => s.id === place.shelter);

  lines.push({ verdict: 'exact', what: `${place.stage} stage`, detail: 'You are at the same step.' });

  // Dispatch has no shelter panel, so there is nothing there to claim was restored.
  if (shelter && place.stage !== 'Dispatch') {
    const moved = place.layout !== now.layout;
    const detail = !moved ? 'Still selected.'
      : now.layout === 'sheet' ? 'The side panel is now a sheet, open at the same shelter.'
      : 'The sheet is now a side panel, open at the same shelter.';
    lines.push({ verdict: moved ? 'adapted' : 'exact', what: shelter.name, detail, shelter: shelter.id });
  }

  if (place.whatIf) {
    const { item, percent, left } = place.whatIf;
    const fresh = whatIfLeft(item, percent, stockOf(state, item));
    lines.push({
      verdict: fresh === left ? 'exact' : 'recomputed',
      what: `What-if: ${percent}% of ${ITEM_NAME[item].toLowerCase()}`,
      detail: fresh === left ? `Still ${amount(left)}.`
        : `Stock changed while you were away. It was ${amount(left)}; it is now ${amount(fresh)}.`,
    });
  }

  const queued = now.queued ?? [];
  const planned = plannedTrucks(state);
  const sent = planned.filter((t) => sentManifest(state, t) && !queued.includes(t));
  const left = planned.filter((t) => !sentManifest(state, t));
  if ((sent.length > 0 || queued.length > 0) && sent.length < planned.length) {
    lines.push({
      verdict: 'unfinished', what: 'Dispatch',
      detail: [`${sent.length} of ${planned.length} trucks sent.`,
        ...queued.map((t) => `${truckName(t)} is waiting for a connection.`),
        ...(left[0] ? [`Continue with ${truckName(left[0])}.`] : [])].join(' '),
    });
  }
  for (const t of TRUCKS) {
    if (sentManifest(state, t)) continue;
    for (const check of Object.keys(CHECKS) as Check[]) {
      const tick = checkState(state, t, check);
      if (tick === 'open') continue;
      lines.push({
        verdict: tick === 'done' ? 'exact' : 'needs-you', what: `${truckName(t)}: ${CHECKS[check]}`,
        detail: tick === 'done' ? 'Still ticked, and the load has not changed.' : 'The load changed after you ticked this. Check it again.',
      });
    }
  }

  const fields = SHELTERS.flatMap((s) => [...ITEMS.map((i) => `alloc/${s.id}/${i}`), `note/${s.id}`]);
  for (const key of fields) {
    const owner = key.split('/')[1]!;
    const draft = draftOf(state, key);
    const line = (verdict: Verdict, detail: string) =>
      lines.push({ verdict, what: describeKey(key), detail, shelter: owner });
    if (state[`draft/${key}`]?.rivals.length) {
      line('needs-you', 'You typed different things on two devices. Both are kept.');
    } else if (draft && !canEdit(now.role)) {
      line('withheld', `Your unsaved "${draft.text}" is kept, but you no longer have permission to save it.`);
    } else if (draft && key.startsWith('alloc/') && isLocked(state, owner)) {
      line('withheld', `The truck has already left, so your unsaved "${draft.text}" cannot be saved.`);
    } else if (draft && baseMoved(state, key, draft)) {
      const saved = state[key]!.current;
      line('needs-you', `${saved.user} saved ${show(saved.value)} while yours, "${draft.text}", was unsaved.`);
    } else if (draft) {
      line('exact', `Unsaved "${draft.text}" is back, ready to save.`);
    }
  }
  for (const key of [...fields, ...SHELTERS.map((s) => `route/${s.id}`), ...ITEMS.map((i) => `stock/${i}`)]) {
    const field = state[key];
    if (!field?.rivals.length) continue;
    const values = [field.current, ...field.rivals].map((o) => `${show(o.value)} (${o.user})`);
    lines.push({
      verdict: 'needs-you', what: describeKey(key), detail: `Saved as ${values.join(' and ')}. Choose one.`,
      ...(key.startsWith('stock/') ? {} : { shelter: key.split('/')[1]! }),
    });
  }
  return { fromDevice: op.device, fromId: place.device ?? null, at: op.at, lines };
}

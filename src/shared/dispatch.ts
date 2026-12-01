import { DEFAULT_STOCK, ITEMS, SHELTERS, type Item, type Shelter } from './domain.ts';
import { sameValue, type Json, type State } from './ops.ts';

export const TRUCKS = ['t1', 't2', 't3', 't4', 't5'] as const;
export type Truck = (typeof TRUCKS)[number];
export const truckName = (t: string) => `Truck ${t.slice(1)}`;
export const CHECKS = { loaded: 'Loaded and counted', briefed: 'Driver briefed' } as const;
export type Check = keyof typeof CHECKS;

/** Exactly what one truck carries, in a fixed order so two manifests can be compared. */
export type Manifest = ({ shelter: string } & Record<Item, number>)[];

const numberAt = (state: State, key: string) => {
  const v = state[key]?.current.value;
  return typeof v === 'number' ? v : 0;
};
export const truckOf = (state: State, shelter: string): string =>
  String(state[`route/${shelter}`]?.current.value ?? '');

export function manifestOf(state: State, truck: string): Manifest {
  return SHELTERS.filter((s) => truckOf(state, s.id) === truck).map((s) => ({
    shelter: s.id,
    water: numberAt(state, `alloc/${s.id}/water`),
    food: numberAt(state, `alloc/${s.id}/food`),
    medical: numberAt(state, `alloc/${s.id}/medical`),
  })).filter((m) => ITEMS.some((i) => m[i] > 0));
}

export const sentManifest = (state: State, truck: string): Manifest | null =>
  (state[`sent/${truck}`]?.current.value ?? null) as Manifest | null;

/** Once a load has left, nobody can edit what was on it. */
export const isLocked = (state: State, shelter: string): boolean =>
  TRUCKS.some((t) => sentManifest(state, t)?.some((m) => m.shelter === shelter));

/** The shelter a plan key belongs to, if changing it would change a load. */
export const loadShelter = (key: string): string | null =>
  /^(?:alloc|route)\/(s\d)/.exec(key)?.[1] ?? null;

export function stockAfterSent(state: State, item: Item): number {
  const counted = state[`stock/${item}`]?.current.value;
  const start = typeof counted === 'number' ? counted : DEFAULT_STOCK[item];
  return start - TRUCKS.reduce((n, t) => n + (sentManifest(state, t) ?? []).reduce((k, m) => k + m[item], 0), 0);
}

export type DispatchProblem = 'already-sent' | 'plan-changed' | 'in-conflict' | 'short-stock';

/**
 * Whether a truck may leave with this load. The server asks this at the moment of sending,
 * so a dispatch queued offline can never go out against a plan that has since changed.
 */
export function dispatchProblem(state: State, truck: string, manifest: Manifest): DispatchProblem | null {
  if (sentManifest(state, truck)) return 'already-sent';
  const now = manifestOf(state, truck);
  if (!now.length || !sameValue(now as unknown as Json, manifest as unknown as Json)) return 'plan-changed';
  const unsettled = manifest.some((m) =>
    [`route/${m.shelter}`, ...ITEMS.map((i) => `alloc/${m.shelter}/${i}`)].some((k) => state[k]?.rivals.length));
  if (unsettled) return 'in-conflict';
  // Another truck could also be fighting over a shelter this truck thinks it serves.
  const rivalRoute = SHELTERS.some((s) => state[`route/${s.id}`]?.rivals.some((r) => r.value === truck));
  if (rivalRoute) return 'in-conflict';
  const short = ITEMS.some((i) => state[`stock/${i}`]?.rivals.length
    || manifest.reduce((n, m) => n + m[i], 0) > stockAfterSent(state, i));
  return short ? 'short-stock' : null;
}

/** Whether a plan change arrives too late because its load has already left. */
export function isTooLate(state: State, key: string, value: Json): boolean {
  const shelter = loadShelter(key);
  if (!shelter) return false;
  if (isLocked(state, shelter)) return true;
  return key.startsWith('route/') && typeof value === 'string' && value !== '' && !!sentManifest(state, value);
}

/** A tick remembers the load it was made against, so it stops counting when the load changes. */
export function checkState(state: State, truck: string, check: Check): 'done' | 'outdated' | 'open' {
  const f = state[`draft/check/${truck}/${check}`];
  if (!f || f.current.value === null || f.rivals.length) return 'open';
  return f.current.value === stamp(manifestOf(state, truck)) ? 'done' : 'outdated';
}
export const stamp = (m: Manifest): string =>
  m.map((x) => [x.shelter, ...ITEMS.map((i) => x[i])].join(':')).join('|');

export const plannedTrucks = (state: State): Truck[] =>
  TRUCKS.filter((t) => sentManifest(state, t) || manifestOf(state, t).length > 0);

/** Shelters with a load but nobody to carry it. */
export const unrouted = (state: State): Shelter[] =>
  SHELTERS.filter((s) => !truckOf(state, s.id) && ITEMS.some((i) => numberAt(state, `alloc/${s.id}/${i}`) > 0));

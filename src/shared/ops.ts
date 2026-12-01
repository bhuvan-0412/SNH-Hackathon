export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/**
 * One change to one field. `saw` is the op whose value the author was looking at,
 * which is what lets us tell "I changed your value" from "we both changed the old one".
 */
export interface Op {
  id: string;
  key: string;
  value: Json;
  saw: string | null;
  /** Ops this one knowingly replaces when a person settles a conflict. */
  settles?: string[];
  /** Device clock, never going backwards. Only orders place checkpoints. */
  at: number;
  user: string;
  device: string;
}
export interface LoggedOp extends Op { seq: number }

export interface Field { current: Op; rivals: Op[] }
export type State = Record<string, Field>;

/** Drafts and places belong to one person and are never sent to anyone else. */
export const isPrivate = (key: string) => key.startsWith('draft/') || key.startsWith('place/');

export const sameValue = (a: Json | undefined, b: Json | undefined): boolean =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

function canonical(v: Json | undefined): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])]));
  }
  return v;
}

/** Apply one op. Every replica applies confirmed ops in server order, so they all converge. */
export function apply(state: State, op: Op): State {
  return { ...state, [op.key]: merge(state[op.key], op) };
}

function merge(field: Field | undefined, op: Op): Field {
  if (!field) return { current: op, rivals: [] };
  const { current, rivals } = field;
  if (current.id === op.id || rivals.some((r) => r.id === op.id)) return field;

  // A truck leaves once. Whatever was logged first is what happened.
  if (op.key.startsWith('sent/')) return field;

  if (op.key.startsWith('place/')) {
    // Where you are has no meaningful merge: the latest place wins, even if it arrives first.
    const newer = op.at > current.at || (op.at === current.at && op.device > current.device);
    return newer ? { current: op, rivals: [] } : field;
  }

  const replaced = new Set([...(op.settles ?? []), ...(op.saw ? [op.saw] : [])]);
  const survivors = [current, ...rivals].filter(
    (other) => !replaced.has(other.id) && !sameValue(other.value, op.value),
  );
  // The server's current value stays in front unless this op replaced or matched it.
  return survivors[0] === current
    ? { current, rivals: [...survivors.slice(1), op] }
    : { current: op, rivals: survivors };
}

export const fold = (ops: Op[], from: State = {}): State => ops.reduce(apply, from);

/** A clock that never repeats or goes backwards, and moves past anything it has seen. */
export class Clock {
  private last = 0;
  tick(now = Date.now()): number { return (this.last = Math.max(now, this.last + 1)); }
  observe(at: number): void { this.last = Math.max(this.last, at); }
}

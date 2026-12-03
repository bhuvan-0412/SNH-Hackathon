import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { dispatchProblem, isTooLate, type Manifest } from '../shared/dispatch.ts';
import { canEdit, type Role } from '../shared/domain.ts';
import { apply, fold, isPrivate, type LoggedOp, type Op, type State } from '../shared/ops.ts';
import type { DeviceInfo, Member, Refusal } from '../shared/protocol.ts';
import { isValidOp } from '../shared/validate.ts';

export type Outcome =
  | { kind: 'logged'; op: LoggedOp }
  | { kind: 'known' }
  | { kind: 'rejected'; reason: Refusal };

/** The append-only log. Its order is the only order that matters. */
export class Store {
  private db: DatabaseSync;
  /** The shared plan, so dispatches and locks are judged against the present. */
  private plan: State;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS ops (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, user TEXT NOT NULL,
        owner TEXT, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS members (user TEXT PRIMARY KEY, role TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tokens (token TEXT PRIMARY KEY, user TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS devices (
        user TEXT, id TEXT, label TEXT, lastHeard INTEGER, clean INTEGER, PRIMARY KEY (user, id));
      CREATE TABLE IF NOT EXISTS refusals (id TEXT, user TEXT, reason TEXT NOT NULL, PRIMARY KEY (id, user));
      INSERT OR IGNORE INTO members VALUES ('Asha', 'lead'), ('Ravi', 'planner');
    `);
    this.plan = fold(this.db.prepare('SELECT body FROM ops WHERE owner IS NULL ORDER BY seq').all()
      .map((r) => JSON.parse(r.body as string) as Op));
  }
  close() { this.db.close(); }

  /** Demo sign-in: hands out a random token for one of the seeded people. */
  signIn(user: string): string | null {
    if (!this.roleOf(user)) return null;
    const token = randomBytes(24).toString('base64url');
    this.db.prepare('INSERT INTO tokens VALUES (?, ?)').run(token, user);
    return token;
  }
  userOf(token: string): string | null {
    return (this.db.prepare('SELECT user FROM tokens WHERE token = ?').get(token)?.user as string) ?? null;
  }

  members(): Member[] {
    return this.db.prepare('SELECT user, role FROM members ORDER BY user').all() as unknown as Member[];
  }
  roleOf(user: string): Role | null {
    return (this.db.prepare('SELECT role FROM members WHERE user = ?').get(user)?.role as Role) ?? null;
  }
  /** Only a lead may change roles, and only between planner and viewer. */
  setRole(by: string, user: string, role: Role): boolean {
    const target = this.roleOf(user);
    if (this.roleOf(by) !== 'lead' || !target || target === 'lead') return false;
    if (role !== 'planner' && role !== 'viewer') return false;
    this.db.prepare('UPDATE members SET role = ? WHERE user = ?').run(role, user);
    return true;
  }

  /**
   * Carried work reaches us from two devices. A request refused from one must stay refused
   * from the other, or a dispatch someone was told did not happen could happen later.
   */
  append(input: unknown, user: string, device: string, now = Date.now()): Outcome {
    if (isValidOp(input)) {
      const before = this.db.prepare('SELECT reason FROM refusals WHERE id = ? AND user = ?').get(input.id, user);
      if (before) return { kind: 'rejected', reason: before.reason as Refusal };
    }
    const outcome = this.decide(input, user, device, now);
    if (outcome.kind === 'rejected' && outcome.reason !== 'invalid') {
      this.db.prepare('INSERT INTO refusals VALUES (?, ?, ?)').run((input as Op).id, user, outcome.reason);
    }
    return outcome;
  }

  private decide(input: unknown, user: string, device: string, now: number): Outcome {
    if (!isValidOp(input)) return { kind: 'rejected', reason: 'invalid' };
    const known = this.db.prepare('SELECT user FROM ops WHERE id = ?').get(input.id);
    if (known) return known.user === user ? { kind: 'known' } : { kind: 'rejected', reason: 'invalid' };
    const role = this.roleOf(user);
    // Handing work over, or taking it, changes nobody's plan, so it needs no editing permission.
    const handing = /^(handover|took)\//.test(input.key);
    if (!role || (!isPrivate(input.key) && !handing && !canEdit(role))) return { kind: 'rejected', reason: 'permission' };
    if (input.key.startsWith('handover/')) {
      const to = (input.value as { to: string }).to;
      if (to === user || !this.roleOf(to)) return { kind: 'rejected', reason: 'invalid' };
    }
    if (input.key.startsWith('took/')) {
      const given = this.plan[`handover/${input.key.slice(5)}`]?.current.value as { to: string } | undefined;
      if (given?.to !== user) return { kind: 'rejected', reason: 'invalid' };
    }

    if (isTooLate(this.plan, input.key, input.value)) return { kind: 'rejected', reason: 'truck-left' };
    if (input.key.startsWith('sent/')) {
      const problem = dispatchProblem(this.plan, input.key.slice(5), input.value as unknown as Manifest);
      if (problem) return { kind: 'rejected', reason: problem };
    }

    // Author and device come from the connection, never from the message. A clock that
    // is far ahead is pulled back so that one bad device cannot win every place forever.
    const op: Op = {
      id: input.id, key: input.key, value: input.value, saw: input.saw,
      ...(input.settles ? { settles: input.settles } : {}),
      at: Math.min(input.at, now + 60_000), user, device,
    };
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO ops (id, user, owner, body) VALUES (?, ?, ?, ?)')
      .run(op.id, user, isPrivate(op.key) ? user : null, JSON.stringify(op));
    if (!isPrivate(op.key)) this.plan = apply(this.plan, op);
    return { kind: 'logged', op: { ...op, seq: Number(lastInsertRowid) } };
  }

  since(after: number, user: string): LoggedOp[] {
    return this.db
      .prepare('SELECT seq, body FROM ops WHERE seq > ? AND (owner IS NULL OR owner = ?) ORDER BY seq')
      .all(after, user)
      .map((r) => ({ ...(JSON.parse(r.body as string) as Op), seq: r.seq as number }));
  }
  head(): number {
    return Number(this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS head FROM ops').get()!.head);
  }

  heard(user: string, id: string, label: string, clean: boolean, now = Date.now()) {
    this.db.prepare(`INSERT INTO devices VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (user, id) DO UPDATE SET label = excluded.label, lastHeard = excluded.lastHeard, clean = excluded.clean`)
      .run(user, id, label, now, clean ? 1 : 0);
  }
  devices(user: string, online: Set<string>): DeviceInfo[] {
    return this.db.prepare('SELECT id, label, lastHeard, clean FROM devices WHERE user = ? ORDER BY lastHeard DESC LIMIT 20')
      .all(user)
      .map((d) => ({
        id: d.id as string, label: d.label as string, lastHeard: d.lastHeard as number,
        clean: !!d.clean, online: online.has(d.id as string),
      }));
  }
}

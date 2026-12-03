import { openDB, type IDBPDatabase } from 'idb';
import { manifestOf, sentManifest, stamp, TRUCKS, type Check, type Truck } from '../shared/dispatch.ts';
import { CarryError, type Capsule } from '../shared/capsule.ts';
import type { Role } from '../shared/domain.ts';
import { Clock, apply, fold, isPrivate, sameValue, type Json, type LoggedOp, type Op, type State } from '../shared/ops.ts';
import type { DeviceInfo, Member, Refusal, ToClient, ToServer } from '../shared/protocol.ts';
import { buildReceipt, draftOf, handoverReceipt, handovers, placeOf, type Draft, type Given, type Handover, type Place, type Receipt } from '../shared/resume.ts';

interface Pending { op: Op; sent: boolean }
export interface Refused { op: Op; reason: Refusal }
interface Saved {
  confirmed: State; cursor: number; outbox: Pending[]; refused: Refused[]; role: Role; members: Member[];
  lastSynced: number | null;
  /** What another device last knew, shown until the server can say for itself. Never confirmed. */
  carried: { cursor: number; fields: State } | null;
  /** Capsules taken in, so the same one is not taken in twice. */
  taken: { id: string; deviceId: string; label: string; at: number }[];
  /** Counts saves, so the newer of the two copies (journal or database) wins on open. */
  gen?: number;
}

export interface Identity { user: string; token: string; deviceId: string; label: string }

const START_PLACE: Place = { stage: 'Needs', shelter: null, focus: null, layout: 'side', whatIf: null };

/**
 * One device's copy of the truth: confirmed ops folded in server order, with this
 * device's own unconfirmed ops on top. Every change reaches IndexedDB before the network.
 */
export class Replica {
  private clock = new Clock();
  private data: Saved = { confirmed: {}, cursor: 0, outbox: [], refused: [], role: 'viewer', members: [], lastSynced: null, carried: null, taken: [] };
  private db: IDBPDatabase | null = null;
  private writing: Promise<void> = Promise.resolve();
  private socket: WebSocket | null = null;
  private inFlight = new Set<string>();
  private retry = 500;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  private stopped = false;
  /** Held off the network on purpose, as the guided tour does to show a lost signal. */
  private held = false;

  readonly me: Identity;
  private url: string;
  view: State = {};
  place: Place = START_PLACE;
  online = false;
  denied = false;
  saveError = false;
  devices: DeviceInfo[] = [];
  version = 0;

  constructor(me: Identity, url: string) { this.me = me; this.url = url; }

  get role() { return this.data.role; }
  get members() { return this.data.members; }
  get pending() { return this.data.outbox.length; }
  get refused() { return this.data.refused; }
  /** Trucks this device has asked to send that the server has not confirmed. */
  get queued(): Truck[] {
    return TRUCKS.filter((t) => this.data.outbox.some((p) => p.op.key === `sent/${t}`));
  }
  get taken() { return this.data.taken; }
  get showsCarried() { return !!this.data.carried; }
  get lastSynced() { return this.data.lastSynced; }

  async open(): Promise<void> {
    this.db = await openDB(`waypoint-${this.me.deviceId}-${this.me.user}`, 1, { upgrade: (db) => void db.createObjectStore('replica') });
    const stored = (await this.db.get('replica', 'saved')) as Saved | undefined;
    const journal = this.readJournal();
    const saved = journal && (journal.gen ?? 0) > (stored?.gen ?? 0) ? journal : stored;
    // Copies written before refusals had a reason held the bare op.
    if (saved) this.data = { ...this.data, ...saved, refused: saved.refused.map((r) => ('op' in r ? r : { op: r as Op, reason: 'permission' })) };
    for (const f of Object.values(this.data.confirmed)) this.clock.observe(f.current.at);
    for (const p of this.data.outbox) this.clock.observe(p.op.at);
    this.rebuild();
    const synced = new Promise<void>((done) => {
      const off = this.subscribe(() => { if (this.online || this.denied) { off(); done(); } });
      // With no network at all there is nothing to wait for.
      this.later(() => { off(); done(); }, globalThis.navigator?.onLine === false ? 0 : 2500);
    });
    this.connect();
    await synced;
    // Adopt the last place once, at open. Later places from other devices never move you.
    this.place = placeOf(this.view)?.place ?? START_PLACE;
    this.changed();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.socket?.close();
    await this.writing;
    this.db?.close();
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getVersion = () => this.version;

  // ---- changes -------------------------------------------------------------

  setPlace(patch: Partial<Place>) {
    const next = { ...this.place, ...patch, device: this.me.deviceId };
    if (sameValue(next as unknown as Json, this.place as unknown as Json)) return;
    this.place = next;
    this.write('place/here', next as unknown as Json);
  }

  setDraft(key: string, text: string) {
    const draft = draftOf(this.view, key);
    const saved = this.view[key]?.current;
    const value: Draft = { text, base: draft ? draft.base : saved?.id ?? null };
    if (saved && saved.id === value.base && text === String(saved.value)) this.clearDraft(key);
    else this.write(`draft/${key}`, value as unknown as Json, this.allOf(`draft/${key}`));
  }

  clearDraft(key: string) {
    if (draftOf(this.view, key) || this.view[`draft/${key}`]?.rivals.length) {
      this.write(`draft/${key}`, null, this.allOf(`draft/${key}`));
    }
  }

  /** Save against whatever the draft was typed on, so a save that crossed yours becomes a conflict. */
  save(key: string, value: Json) {
    const draft = draftOf(this.view, key);
    this.writeFrom(key, value, draft ? draft.base : this.view[key]?.current.id ?? null);
    this.clearDraft(key);
  }

  /** A person looked at every value of this field and chose one. */
  settle(key: string, value: Json) {
    this.write(key, value, this.allOf(key));
    if (!key.startsWith('draft/')) this.clearDraft(key);
  }

  receipt(layout: Place['layout']): Receipt | null {
    return buildReceipt(this.view, { role: this.role, layout, queued: this.queued });
  }

  /** Ask for a truck to leave with exactly the load on this screen. */
  dispatch(truck: Truck) {
    if (sentManifest(this.view, truck)) return;
    this.writeFrom(`sent/${truck}`, manifestOf(this.view, truck) as unknown as Json, null);
  }
  /**
   * Pack this device's unconfirmed work for another one. From here on these ops may reach
   * the server by another road, so they are frozen first: never merged, changed or cancelled.
   */
  async pack(): Promise<Capsule> {
    for (const p of this.data.outbox) p.sent = true;
    await this.persist();
    if (this.saveError) throw new CarryError('This device is out of storage, so the work cannot be packed safely.');
    this.changed();
    const ops = this.data.outbox.map((p) => p.op);
    const known = this.base();
    return {
      id: crypto.randomUUID(), user: this.me.user, deviceId: this.me.deviceId, label: this.me.label, at: this.clock.tick(),
      ops, cursor: Math.max(this.data.cursor, this.data.carried?.cursor ?? 0), fields: known,
    };
  }

  /** Take in work carried from another of this person's devices. Returns the place it came from. */
  async unpack(c: Capsule, layout: Place['layout'] = 'side'): Promise<Receipt | null> {
    if (c.user !== this.me.user) throw new CarryError(`This is ${c.user}'s work. Sign in as ${c.user} to bring it here.`);
    if (c.deviceId === this.me.deviceId) throw new CarryError('This work came from this device, so it is already here.');
    if (this.data.taken.some((t) => t.id === c.id)) throw new CarryError('This work has already been brought here.');

    this.clock.observe(Math.min(c.at, Date.now() + 60_000));
    const have = new Set(this.data.outbox.map((p) => p.op.id));
    this.data.outbox.push(...c.ops.filter((o) => !have.has(o.id)).map((op) => ({ op, sent: true })));
    // Only useful while we cannot ask the server, and only if it is ahead of what we have.
    if (!this.online && c.cursor > Math.max(this.data.cursor, this.data.carried?.cursor ?? 0)) {
      this.data.carried = { cursor: c.cursor, fields: { ...this.data.carried?.fields, ...c.fields } };
    }
    this.data.taken = [...this.data.taken, { id: c.id, deviceId: c.deviceId, label: c.label, at: c.at }].slice(-20);
    this.rebuild();

    const from = placeOf(fold(c.ops, c.fields));
    const state = from ? { ...this.view, 'place/here': { current: from.op, rivals: [] } } : this.view;
    const receipt = from ? buildReceipt(state, { role: this.role, layout, queued: this.queued }) : null;
    if (from) {
      this.place = from.place;
      this.write('place/here', from.place as unknown as Json);
    }
    await this.persist();
    if (this.saveError) throw new CarryError('This device is out of storage, so the work may not survive a restart.');
    this.changed();
    void this.flush();
    return receipt;
  }

  canCancel(truck: Truck): boolean {
    return this.data.outbox.some((p) => p.op.key === `sent/${truck}` && !p.sent);
  }
  /** Only a dispatch that was never offered to the network can be taken back with certainty. */
  cancelDispatch(truck: Truck): boolean {
    if (!this.canCancel(truck)) return false;
    this.data.outbox = this.data.outbox.filter((p) => p.op.key !== `sent/${truck}`);
    this.rebuild();
    void this.persist();
    this.changed();
    return true;
  }
  tick(truck: Truck, check: Check, on: boolean) {
    const key = `draft/check/${truck}/${check}`;
    this.write(key, on ? stamp(manifestOf(this.view, truck)) : null, this.allOf(key));
  }

  /** Handovers waiting for this person to take them. */
  get incoming(): Given[] {
    return handovers(this.view).filter((g) => g.value.to === this.me.user && !g.taken);
  }
  /** The last handover this person gave, and whether it was taken. */
  get given(): Given | null {
    return handovers(this.view).filter((g) => g.op.user === this.me.user).at(-1) ?? null;
  }
  handoverReceipt(g: Given, layout: Place['layout']): Receipt | null {
    return handoverReceipt(this.view, g, { role: this.role, layout, queued: this.queued });
  }

  /** Give a teammate this place and every unsaved thing. They travel with the handover, so they leave here. */
  handOver(to: string, note: string) {
    const drafts = Object.fromEntries(Object.entries(this.view)
      .filter(([k, f]) => k.startsWith('draft/') && f.current.value !== null && !f.rivals.length)
      .map(([k, f]) => [k, f.current.value]));
    const value: Handover = { to, note: note.slice(0, 500), place: { ...this.place, device: this.me.deviceId }, drafts };
    this.writeFrom(`handover/${crypto.randomUUID()}`, value as unknown as Json, null);
    for (const key of Object.keys(drafts)) this.write(key, null, this.allOf(key));
  }

  /** Take a teammate's place and unsaved work. Your own unsaved typing is never overwritten. */
  takeOver(g: Given, layout: Place['layout']) {
    for (const [key, value] of Object.entries(g.value.drafts)) {
      if (this.view[key]?.current.value != null) continue;
      this.write(key, value, this.allOf(key));
    }
    this.setPlace({ ...g.value.place, layout });
    this.writeFrom(`took/${g.id}`, true, null);
  }

  setRole(user: string, role: Role) { this.send({ t: 'setRole', user, role }); }
  dismissRefused() { this.data.refused = []; this.persist(); this.changed(); }

  private allOf(key: string): string[] {
    const f = this.view[key];
    return f ? [f.current.id, ...f.rivals.map((r) => r.id)] : [];
  }
  private write(key: string, value: Json, settles?: string[]) {
    this.writeFrom(key, value, this.view[key]?.current.id ?? null, settles);
  }
  private writeFrom(key: string, value: Json, saw: string | null, settles?: string[]) {
    const op: Op = {
      id: crypto.randomUUID(), key, value, saw, ...(settles && settles.length > 1 ? { settles } : {}),
      at: this.clock.tick(), user: this.me.user, device: this.me.label,
    };
    // Keystrokes that have never been offered to the network collapse into one op.
    const i = isPrivate(key) ? this.data.outbox.findIndex((p) => !p.sent && p.op.key === key) : -1;
    if (i >= 0) {
      const old = this.data.outbox[i]!.op;
      op.saw = old.saw;
      const others = [...new Set([...(old.settles ?? []), ...(settles ?? [])])].filter((id) => id !== old.id);
      if (others.length) op.settles = others; else delete op.settles;
      this.data.outbox.splice(i, 1);
    }
    this.data.outbox.push({ op, sent: false });
    this.rebuild();
    this.persist();
    this.changed();
    if (this.flushTimer === null) {
      this.flushTimer = this.later(() => { this.flushTimer = null; void this.flush(); }, 250);
    }
  }

  private base(): State {
    const c = this.data.carried;
    return c && c.cursor > this.data.cursor ? { ...this.data.confirmed, ...c.fields } : this.data.confirmed;
  }
  private rebuild() { this.view = fold(this.data.outbox.map((p) => p.op), this.base()); }
  private changed() { this.version++; for (const fn of [...this.listeners]) fn(); }

  /** State, cursor and outbox are written together, so a crash can never leave them disagreeing. */
  /**
   * IndexedDB writes finish later, and a reload or crash in that gap would lose the last keystroke.
   * localStorage writes at once, so every save goes there first as a journal; open takes the newer copy.
   */
  private get journalKey() { return `waypoint-journal-${this.me.deviceId}-${this.me.user}`; }
  private readJournal(): Saved | null {
    try { return JSON.parse(globalThis.localStorage?.getItem(this.journalKey) ?? 'null') as Saved | null; } catch { return null; }
  }
  private persist(): Promise<void> {
    this.data.gen = (this.data.gen ?? 0) + 1;
    const copy = structuredClone(this.data);
    try { globalThis.localStorage?.setItem(this.journalKey, JSON.stringify(copy)); } catch { /* full: the database copy still follows */ }
    this.writing = this.writing
      .then(async () => {
        await this.db!.put('replica', copy, 'saved');
        if (this.saveError) { this.saveError = false; this.changed(); }
      })
      .catch(() => { if (!this.saveError) { this.saveError = true; this.changed(); } });
    return this.writing;
  }

  // ---- network -------------------------------------------------------------

  private later(fn: () => void, ms: number) {
    const t = setTimeout(() => { this.timers.delete(t); if (!this.stopped) fn(); }, ms);
    this.timers.add(t);
    return t;
  }
  private send(m: ToServer): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(m));
    return true;
  }

  private connect() {
    if (this.socket || this.held) return;
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.onopen = () => this.send({
      t: 'hello', token: this.me.token, deviceId: this.me.deviceId, label: this.me.label, after: this.data.cursor,
    });
    socket.onmessage = (e) => { if (socket === this.socket) this.receive(JSON.parse(String(e.data)) as ToClient); };
    socket.onclose = () => {
      if (socket !== this.socket || this.stopped) return;
      this.socket = null;
      this.online = false;
      this.inFlight.clear();
      this.changed();
      if (!this.denied) this.later(() => this.connect(), this.retry);
      this.retry = Math.min(this.retry * 2, 8000);
    };
  }

  /** Drop the line at once when the browser reports the network is gone. */
  networkLost() {
    const s = this.socket;
    if (!s) return;
    s.close();
    s.onclose?.(new CloseEvent('close'));
  }
  /** Do not sit out the backoff once the network is known to be back. */
  networkBack() { if (!this.socket && !this.stopped && !this.denied) this.connect(); }
  /** Stay off the network until released, whatever the browser says. */
  hold(off: boolean) {
    this.held = off;
    if (off) this.networkLost(); else this.networkBack();
  }
  /** Tidy close. Only promises "nothing stranded" when that is true. */
  leaving() { if (this.pending === 0) this.send({ t: 'bye' }); else void this.flush(); }

  private receive(m: ToClient) {
    switch (m.t) {
      case 'denied': this.denied = true; break;
      case 'welcome':
        if (m.head < this.data.cursor) { // The server lost its history: start from its beginning.
          this.data = { ...this.data, confirmed: {}, cursor: 0 };
          this.socket?.close();
          break;
        }
        this.online = true;
        this.data.carried = null;
        this.retry = 500;
        this.data.role = m.role;
        this.data.members = m.members;
        this.devices = m.devices;
        this.confirm(m.ops);
        this.data.cursor = Math.max(this.data.cursor, m.head);
        this.synced();
        void this.flush();
        break;
      case 'ops': this.confirm(m.ops); this.synced(); break;
      case 'ack': this.forget(m.ids); this.synced(); break;
      case 'reject': this.reject(m.id, m.reason); break;
      case 'members': this.data.role = m.role; this.data.members = m.members; break;
      case 'devices': this.devices = m.devices; break;
    }
    this.rebuild();
    void this.persist();
    this.changed();
  }
  private synced() { this.data.lastSynced = Date.now(); }

  private confirm(ops: LoggedOp[]) {
    for (const { seq, ...op } of ops) {
      this.clock.observe(op.at);
      if (seq <= this.data.cursor) continue;
      this.data.confirmed = apply(this.data.confirmed, op);
      this.data.cursor = seq;
    }
    this.forget(ops.map((o) => o.id));
  }
  private forget(ids: string[]) {
    const gone = new Set(ids);
    this.data.outbox = this.data.outbox.filter((p) => !gone.has(p.op.id));
  }

  /** A refused save goes back to being an unsaved draft, so the work is never lost. */
  private reject(id: string, reason: Refusal) {
    const p = this.data.outbox.find((x) => x.op.id === id);
    if (!p) return;
    this.forget([id]);
    this.rebuild();
    if (isPrivate(p.op.key)) return;
    this.data.refused = [...this.data.refused, { op: p.op, reason }];
    // A handover that did not go through gives the unsaved work back.
    if (p.op.key.startsWith('handover/')) {
      for (const [key, value] of Object.entries((p.op.value as unknown as Handover).drafts)) {
        if (this.view[key]?.current.value == null) this.write(key, value, this.allOf(key));
      }
    }
    if (/^(alloc|note)\//.test(p.op.key) && !draftOf(this.view, p.op.key)) {
      const draft: Draft = { text: String(p.op.value), base: p.op.saw };
      this.write(`draft/${p.op.key}`, draft as unknown as Json, this.allOf(`draft/${p.op.key}`));
    }
  }

  private async flush(): Promise<void> {
    if (!this.online) return;
    const socket = this.socket;
    const batch = this.data.outbox.filter((p) => !this.inFlight.has(p.op.id)).slice(0, 500);
    if (!batch.length) return;
    // Record "may have been sent" before sending. After a crash these must be resent unchanged.
    for (const p of batch) { p.sent = true; this.inFlight.add(p.op.id); }
    await this.persist();
    if (socket !== this.socket || !this.send({ t: 'push', ops: batch.map((p) => p.op) })) {
      if (socket === this.socket) for (const p of batch) this.inFlight.delete(p.op.id);
      return;
    }
    if (this.data.outbox.some((p) => !this.inFlight.has(p.op.id))) await this.flush();
  }
}

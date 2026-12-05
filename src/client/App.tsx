import { isLocked } from '../shared/dispatch.ts';
import type { Refusal } from '../shared/protocol.ts';
import { CarryDialog } from './Carry.tsx';
import { HandOverDialog } from './Handover.tsx';
import { DispatchStage, ReviewStage, RouteStage } from './Stages.tsx';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ITEMS, ITEM_NAME, SHELTERS, STAGES, canEdit, whatIfLeft, type Item, type Shelter, type Stage } from '../shared/domain.ts';
import { amount, baseMoved, describeKey, draftOf, show, stockOf, type Given, type Receipt, type Verdict } from '../shared/resume.ts';
import type { Replica } from './replica.ts';

const VERDICT: Record<Verdict, string> = {
  exact: 'Exact', adapted: 'Adapted', recomputed: 'Recomputed', 'needs-you': 'Needs you', withheld: 'Withheld', unfinished: 'Unfinished',
};
const TITLE: Record<Stage, string> = {
  Needs: 'What each shelter needs', Allocate: 'Who gets what', Route: 'Which truck goes where',
  Review: 'Check before sending', Dispatch: 'Send the trucks',
};
const HINT: Record<Stage, string> = {
  Needs: 'Start here to see the size of the job. When you are ready, go to Allocate.',
  Allocate: 'Pick a shelter, type how much it gets, and save each figure.',
  Route: 'Give every shelter that has a load a truck.',
  Review: 'Anything listed here must be sorted before the trucks go.',
  Dispatch: 'Tick both checks for a truck, then send it. Each truck can leave only once.',
};
/** What needs the person comes first on a receipt; what came back unchanged comes last. */
const ORDER: Verdict[] = ['needs-you', 'withheld', 'unfinished', 'recomputed', 'adapted', 'exact'];
const REFUSED: Record<Refusal, string> = {
  permission: 'not saved, because you no longer have permission. Anything you typed is kept as unsaved.',
  invalid: 'not saved, because the server could not read it.',
  'truck-left': 'not saved, because that truck has already left. Anything you typed is kept as unsaved.',
  'already-sent': 'not sent again, because someone had already sent it.',
  'plan-changed': 'not sent, because the load changed before your dispatch arrived. Review it and send again.',
  'in-conflict': 'not sent, because part of the load has two values and someone must choose.',
  'short-stock': 'not sent, because there is not enough stock left for this load.',
};
export const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const wide = matchMedia('(min-width: 900px)');
const useLayout = () => useSyncExternalStore(
  (fn) => { wide.addEventListener('change', fn); return () => wide.removeEventListener('change', fn); },
  () => (wide.matches ? 'side' : 'sheet') as 'side' | 'sheet',
);

export function App({ replica, signOut, incoming }: { replica: Replica; signOut: () => void; incoming: string | null }) {
  useSyncExternalStore(replica.subscribe, replica.getVersion);
  const layout = useLayout();
  const { view, place, role } = replica;
  const editable = canEdit(role);
  const [receipt, setReceipt] = useState<Receipt | null>(() => replica.receipt(layout));
  const [carrying, setCarrying] = useState<string | null | false>(incoming ?? false);
  const [handing, setHanding] = useState(false);
  const [looking, setLooking] = useState<Given | null>(null);
  const [hidGiven, setHidGiven] = useState('');
  const given = replica.given;
  useEffect(() => { if (incoming) setCarrying(incoming); }, [incoming]);
  const shelter = SHELTERS.find((s) => s.id === place.shelter) ?? null;
  const carriedAt = (id: string) => Math.max(0, ...replica.taken.filter((t) => t.deviceId === id).map((t) => t.at));
  const stranded = replica.devices.filter((d) => d.id !== replica.me.deviceId && !d.online && !d.clean);
  const [hidGap, setHidGap] = useState(0);
  const newestGap = Math.max(0, ...stranded.map((d) => d.lastHeard));

  // Put the cursor back in the field it was in, once, after the receipt is closed.
  const restoring = useRef(place.focus);
  useEffect(() => {
    if (receipt || !restoring.current) return;
    const el = document.querySelector<HTMLInputElement>(`.panel [data-key="${CSS.escape(restoring.current)}"]`);
    restoring.current = null;
    el?.focus();
    el?.scrollIntoView({ block: 'center' });
  }, [receipt]);

  // Having seen the recomputed figure, the person should not be told about it again next time.
  const closeReceipt = () => {
    const w = replica.place.whatIf;
    if (w) replica.setPlace({ whatIf: { ...w, left: whatIfLeft(w.item, w.percent, stockOf(replica.view, w.item)) } });
    setReceipt(null);
  };
  const pick = (id: string | null) => replica.setPlace({ shelter: id, focus: null, layout });

  return <>
    <header className="top">
      <strong className="brand"><Mark /><span className="word">Waypoint</span></strong>
      <span className={`link ${replica.online ? (replica.pending ? 'busy' : 'on') : 'off'}`} role="status">
        {replica.online ? (replica.pending ? `Syncing ${replica.pending}` : 'Synced')
          : `Offline${replica.pending ? `, ${replica.pending} kept here` : ''}`}
      </span>
      <span className="who">{replica.me.user}, {role}, on {replica.me.label}</span>
      <button className="menu-button" popoverTarget="app-menu">Menu</button>
      <div id="app-menu" className="menu" popover="auto">
        {([
          ['Hand over', 'Give a teammate your place and unsaved work', () => setHanding(true)],
          ['Carry', 'Move work to your other device with no network', () => setCarrying(null)],
          ['Sign out', 'Unsaved work stays on this device', signOut],
        ] as const).map(([name, what, act]) => <button key={name} aria-label={name} aria-describedby={`menu-${name.replace(' ', '-')}`}
          onClick={() => { document.getElementById('app-menu')?.hidePopover(); act(); }}>
          {name}<small id={`menu-${name.replace(' ', '-')}`}>{what}</small></button>)}
      </div>
    </header>

    <nav className="stages" aria-label="Workflow">
      {STAGES.map((s, i) => <button key={s} aria-current={s === place.stage ? 'step' : undefined}
        onClick={() => replica.setPlace({ stage: s, layout, focus: null })}><span className="n">{i + 1}.</span> {s}</button>)}
    </nav>

    {replica.saveError && <p className="notice bad" role="alert">This device is out of storage. New typing may not survive a crash.</p>}
    {replica.denied && <p className="notice bad" role="alert">Your sign-in is no longer valid. Work stays on this device; sign in again as {replica.me.user} to sync it.</p>}
    {newestGap > hidGap && <div className="notice gap">
      <div>{stranded.map((d) => <p key={d.id}>{carriedAt(d.id) > d.lastHeard
        ? `You carried ${d.label}'s work here at ${time(carriedAt(d.id))}. Anything done on it after that is still only there.`
        : `${d.label} was last heard from at ${time(d.lastHeard)}, and did not close normally. It may hold newer edits that are not here yet. They will merge when it reconnects.`}</p>)}</div>
      <button className="plain" onClick={() => setHidGap(newestGap)}>Dismiss</button>
    </div>}
    {replica.incoming.map((g) => <div className="notice give" key={g.id}>
      <p>{g.op.user} handed work to you at {time(g.op.at)}{g.value.note ? `: "${g.value.note}"` : '.'}</p>
      <button onClick={() => setLooking(g)}>Look</button>
    </div>)}
    {given && given.id !== hidGiven && <div className="notice give">
      <p>You handed your work to {given.value.to} at {time(given.op.at)}.{' '}
        {given.taken ? `${given.value.to} took over at ${time(given.taken.at)}.` : `Waiting for ${given.value.to} to take over.`}</p>
      <button className="plain" onClick={() => setHidGiven(given.id)}>Dismiss</button>
    </div>}
    {replica.refused.length > 0 && <div className="notice bad" role="alert">
      <div>{replica.refused.map(({ op, reason }) => <p key={op.id}>{describeKey(op.key)}
        {/^(alloc|note|route|stock)/.test(op.key) ? ` (${show(op.value)})` : ''}: {REFUSED[reason]}</p>)}</div>
      <button className="plain" onClick={() => replica.dismissRefused()}>Dismiss</button>
    </div>}

    <div className={`work ${shelter && place.stage !== 'Dispatch' ? layout : ''}`}>
      <main>
        <h1>{TITLE[place.stage]}</h1>
        <p className="hint">{HINT[place.stage]}</p>
        {(place.stage === 'Needs' || place.stage === 'Allocate') && <ShelterTable replica={replica} pick={pick} />}
        {place.stage === 'Route' && <RouteStage replica={replica} pick={pick} />}
        {place.stage === 'Review' && <ReviewStage replica={replica} pick={pick} />}
        {place.stage === 'Dispatch' && <DispatchStage replica={replica} />}
        {place.stage === 'Allocate' && <WhatIf replica={replica} layout={layout} />}
        {role === 'lead' && place.stage === 'Needs' && <People replica={replica} />}
      </main>
      {shelter && place.stage !== 'Dispatch' && <Panel key={shelter.id} shelter={shelter} replica={replica} editable={editable} layout={layout} close={() => pick(null)} />}
    </div>

    {carrying !== false && <CarryDialog replica={replica} layout={layout} incoming={carrying}
      close={() => setCarrying(false)} arrived={(r) => { restoring.current = replica.place.focus; setReceipt(r); }} />}
    {handing && <HandOverDialog replica={replica} close={() => setHanding(false)} />}
    {looking && <ReceiptDialog key={looking.id} receipt={replica.handoverReceipt(looking, layout) ?? { fromDevice: looking.op.device, fromId: null, at: looking.op.at, lines: [] }}
      replica={replica} gap="" close={() => setLooking(null)}
      title={`${looking.op.user} handed this to you at ${time(looking.op.at)}, from ${looking.op.device}`}
      note={looking.value.note} primary="Take over" secondary="Not now"
      act={() => { restoring.current = looking.value.place.focus; replica.takeOver(looking, layout); }} />}
    {receipt && carrying === false && !looking && <ReceiptDialog receipt={receipt} replica={replica} gap={stranded.map((d) => d.label).join(' and ')} close={closeReceipt}
      go={(id) => { restoring.current = null; replica.setPlace({ shelter: id, stage: 'Allocate', focus: null, layout }); closeReceipt(); }} />}
  </>;
}

function ReceiptDialog(p: {
  gap: string; receipt: Receipt; replica: Replica; close: () => void; go?: (shelter: string) => void;
  title?: string; note?: string; primary?: string; secondary?: string; act?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    ref.current?.querySelector<HTMLButtonElement>('.primary')?.focus({ preventScroll: true });
    if (ref.current) ref.current.scrollTop = 0;
    // Focusing the sticky button can still scroll on some screens; the top of the receipt comes first.
    const top = requestAnimationFrame(() => { if (ref.current) ref.current.scrollTop = 0; });
    return () => cancelAnimationFrame(top);
  }, []);
  const here = p.receipt.fromId === p.replica.me.deviceId;
  const count = (v: Verdict) => p.receipt.lines.filter((l) => l.verdict === v).length;
  const attention = count('needs-you') + count('withheld') + count('unfinished');
  return <dialog ref={ref} className="receipt" onClose={p.close} aria-labelledby="receipt-title">
    <div className="band">
    <h2 id="receipt-title">{p.title ?? `You were here at ${time(p.receipt.at)}${here ? '' : p.receipt.fromDevice === p.replica.me.label ? `, on another ${p.receipt.fromDevice}` : `, on ${p.receipt.fromDevice}`}`}</h2>
    {p.note && <p className="said">"{p.note}"</p>}
    <p className="summary">{attention ? `${attention} of ${p.receipt.lines.length} things ${attention === 1 ? 'needs' : 'need'} a look.` : p.replica.online ? 'Everything is back and checked against what is true now.' : 'Everything is back.'}
      {!p.replica.online && (p.replica.showsCarried ? ' You are offline, so this is checked against what you carried here.'
        : ' You are offline, so this is checked against the last copy on this device.')}</p>
    <ol className="strip" aria-hidden="true">{[...p.receipt.lines].sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict)).map((l, i) => <li key={i} className={l.verdict} />)}</ol>
    </div>
    {p.gap && <p className="caveat">{p.gap} did not close normally and may hold newer edits. This is checked against everything received so far.</p>}
    <ul>{[...p.receipt.lines].sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict)).map((l, i) => <li key={i} className={l.verdict}>
      <span className="verdict">{VERDICT[l.verdict]}</span>
      <div><strong>{l.what}</strong><p>{l.detail}</p></div>
      {p.go && l.shelter && (l.verdict === 'needs-you' || l.verdict === 'withheld')
        && <button onClick={() => p.go!(l.shelter!)}>Open</button>}
    </li>)}</ul>
    <div className="actions row">
      {p.secondary && <button className="plain" onClick={() => ref.current?.close()}>{p.secondary}</button>}
      <button className="primary" onClick={() => { p.act?.(); ref.current?.close(); }}>{p.primary ?? 'Carry on'}</button>
    </div>
  </dialog>;
}

function ShelterTable({ replica, pick }: { replica: Replica; pick: (id: string) => void }) {
  const { view, place } = replica;
  const allocating = place.stage === 'Allocate';
  return <table>
    <thead><tr><th scope="col">Shelter</th>{ITEMS.map((i) => <th scope="col" key={i}>{ITEM_NAME[i]}</th>)}</tr></thead>
    <tbody>{SHELTERS.map((s) => {
      const keys = [...ITEMS.map((i) => `alloc/${s.id}/${i}`), `note/${s.id}`];
      const unsaved = keys.some((k) => draftOf(view, k));
      const clash = keys.some((k) => {
        const draft = draftOf(view, k);
        return view[k]?.rivals.length || view[`draft/${k}`]?.rivals.length || (draft && baseMoved(view, k, draft));
      });
      return <tr key={s.id} className={place.shelter === s.id ? 'picked' : ''}>
        <th scope="row"><button className="plain" aria-pressed={place.shelter === s.id} onClick={() => pick(s.id)}>{s.name}</button>
          <small>{s.people} people{clash ? ', needs your choice' : unsaved ? ', unsaved changes' : ''}</small></th>
        {ITEMS.map((i) => {
          const got = Number(view[`alloc/${s.id}/${i}`]?.current.value ?? 0);
          return <td key={i}>{allocating ? <>{`${got} / ${s.need[i]}`}<Gauge value={got} need={s.need[i]} /></> : s.need[i]}</td>;
        })}
      </tr>;
    })}</tbody>
  </table>;
}

function WhatIf({ replica, layout }: { replica: Replica; layout: 'side' | 'sheet' }) {
  const { view, place, role } = replica;
  const item: Item = place.whatIf?.item ?? 'water';
  const percent = place.whatIf?.percent ?? 100;
  const stock = stockOf(view, item);
  const left = whatIfLeft(item, percent, stock);
  const set = (i: Item, n: number) => replica.setPlace({ layout, whatIf: { item: i, percent: n, left: whatIfLeft(i, n, stockOf(view, i)) } });
  const clash = view[`stock/${item}`]?.rivals.length;
  return <section className="whatif">
    <h2>What if</h2>
    <label>Every shelter gets <output>{percent}%</output> of its
      <select value={item} onChange={(e) => set(e.target.value as Item, percent)}>
        {ITEMS.map((i) => <option key={i} value={i}>{ITEM_NAME[i].toLowerCase()}</option>)}
      </select></label>
    <input type="range" aria-label="Percent of need" min={0} max={100} step={5} value={percent} onChange={(e) => set(item, Number(e.target.value))} />
    <Supply demand={stock - left} stock={stock} />
    <p className={left < 0 ? 'short' : ''}>{amount(left)} from {stock} in stock</p>
    {clash ? <Choose field={`stock/${item}`} replica={replica} />
      : canEdit(role) && <StockEdit key={`${item}:${stock}`} stock={stock} save={(n) => replica.save(`stock/${item}`, n)} />}
  </section>;
}

function StockEdit({ stock, save }: { stock: number; save: (n: number) => void }) {
  const [text, setText] = useState(String(stock));
  const n = count(text);
  return <form className="row" onSubmit={(e) => { e.preventDefault(); if (n !== null) save(n); }}>
    <label>Correct the stock count <input inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} /></label>
    <button disabled={n === null || n === stock}>Update</button>
  </form>;
}

const count = (t: string): number | null => (/^\d{1,5}$/.test(t.trim()) ? Number(t) : null);

function Panel(p: { shelter: Shelter; replica: Replica; editable: boolean; layout: 'side' | 'sheet'; close: () => void }) {
  return <aside className="panel" aria-label={p.shelter.name}>
    <div className="row"><h2>{p.shelter.name} <small>{p.shelter.people} people</small></h2><button className="plain" onClick={p.close}>Close</button></div>
    {!p.editable && <p className="notice bad">You can look but not save. Anything you typed is kept.</p>}
    {isLocked(p.replica.view, p.shelter.id) && <p className="notice gap">This load has left, so its amounts are fixed.</p>}
    {ITEMS.map((i) => <EditField key={i} {...p} editable={p.editable && !isLocked(p.replica.view, p.shelter.id)} field={`alloc/${p.shelter.id}/${i}`} label={ITEM_NAME[i]} hint={`needs ${p.shelter.need[i]}`} need={p.shelter.need[i]} />)}
    <EditField field={`note/${p.shelter.id}`} label="Note for the driver" long {...p} />
  </aside>;
}

function EditField(p: { field: string; label: string; hint?: string; need?: number; long?: boolean; replica: Replica; editable: boolean; layout: 'side' | 'sheet' }) {
  const { replica, field } = p;
  const saved = replica.view[field]?.current.value ?? null;
  const draft = draftOf(replica.view, field);
  const text = draft ? draft.text : saved === null ? '' : String(saved);
  const value = p.long ? text : count(text);
  const clash = !!replica.view[field]?.rivals.length;
  const draftClash = !!replica.view[`draft/${field}`]?.rivals.length;
  const moved = !!draft && !clash && baseMoved(replica.view, field, draft);
  const blocked = !p.editable || value === null || (p.long && text.length > 2000);
  const common = {
    id: field, 'data-key': field, value: text, readOnly: !p.editable,
    onFocus: () => replica.setPlace({ focus: field, layout: p.layout }),
    onChange: (e: { target: { value: string } }) => replica.setDraft(field, e.target.value.slice(0, 2000)),
  };
  return <form className={`field${draft ? ' unsaved' : ''}`} onSubmit={(e) => {
    e.preventDefault();
    if (draft && !blocked && !clash && !draftClash && !moved) replica.save(field, value);
  }}>
    <label htmlFor={field}>{p.label} {p.hint && <small>{p.hint}</small>}</label>
    {p.long ? <textarea rows={3} {...common} /> : <input inputMode="numeric" autoComplete="off" {...common} />}
    {p.need !== undefined && <Gauge value={typeof value === 'number' ? value : Number(saved ?? 0)} need={p.need} unsaved={!!draft} />}
    {draft && value === null && <small className="short">Enter a whole number.</small>}
    {draftClash ? <Choose field={`draft/${field}`} replica={replica} />
      : clash ? <Choose field={field} replica={replica} disabled={!p.editable} extra={draft && value !== null ? value : undefined} />
      : moved ? <div className="choose"><p>{replica.view[field]!.current.user} saved {show(saved)} after you started typing.</p>
          <button type="button" disabled={blocked} onClick={() => replica.settle(field, value)}>Save mine: {text}</button>
          <button type="button" onClick={() => replica.clearDraft(field)}>Take {show(saved)}</button></div>
      : draft && <div className="row"><small>Unsaved</small>
          <button type="button" className="plain" onClick={() => replica.clearDraft(field)}>Discard</button>
          <button disabled={blocked}>Save</button></div>}
  </form>;
}

export function Choose({ field, replica, disabled, extra }: { field: string; replica: Replica; disabled?: boolean; extra?: string | number | undefined }) {
  const f = replica.view[field];
  if (!f) return null;
  const isDraft = field.startsWith('draft/');
  const label = (v: unknown) => (isDraft ? (v ? (v as { text: string }).text || 'nothing' : 'nothing typed') : show(v as never));
  return <div className="choose"><p>{isDraft ? 'You typed different things on two devices.' : 'Two people saved different values.'} Choose one.</p>
    {[f.current, ...f.rivals].map((o) => <button type="button" key={o.id} disabled={disabled} onClick={() => replica.settle(field, o.value)}>
      {label(o.value)} <small>{isDraft ? o.device : o.user}, {time(o.at)}</small></button>)}
    {extra !== undefined && <button type="button" disabled={disabled} onClick={() => replica.settle(field, extra)}>{show(extra)} <small>yours, unsaved</small></button>}
  </div>;
}

function People({ replica }: { replica: Replica }) {
  return <section><h2>People</h2>
    {replica.members.filter((m) => m.role !== 'lead').map((m) => <div className="row" key={m.user}>
      <span>{m.user}, {m.role}</span>
      <button disabled={!replica.online} onClick={() => replica.setRole(m.user, m.role === 'viewer' ? 'planner' : 'viewer')}>
        {m.role === 'viewer' ? `Let ${m.user} edit` : `Stop ${m.user} editing`}</button>
    </div>)}
  </section>;
}

/** A level against a painted gauge: the fill is what is planned, the mark is what is needed. */
export function Gauge({ value, need, unsaved }: { value: number; need: number; unsaved?: boolean }) {
  const top = Math.max(need * 1.25, value, 1);
  const pct = (n: number) => `${Math.min(100, (n / top) * 100).toFixed(1)}%`;
  const state = value === 0 ? 'empty' : value < need ? 'under' : value > need ? 'over' : 'met';
  return <span className={`gauge ${state}${unsaved ? ' hatched' : ''}`} aria-hidden="true"
    style={{ '--fill': pct(value), '--mark': pct(need) } as React.CSSProperties}><span className="fill" /><span className="mark" /></span>;
}

/** What the what-if would hand out, against what is in stock. Past the stock line it runs red. */
function Supply({ demand, stock }: { demand: number; stock: number }) {
  const top = Math.max(demand, stock, 1) * 1.08;
  const pct = (n: number) => `${((n / top) * 100).toFixed(1)}%`;
  return <span className={`supply${demand > stock ? ' short' : ''}`} aria-hidden="true"
    style={{ '--fill': pct(Math.min(demand, stock)), '--over': pct(Math.max(0, demand - stock)), '--mark': pct(stock) } as React.CSSProperties}>
    <span className="fill" /><span className="over" /><span className="mark"><small>stock {stock}</small></span></span>;
}

/** The brand mark: one section of a river gauge staff. */
export function Mark() {
  return <svg className="mark-glyph" viewBox="0 0 20 24" aria-hidden="true">
    <path d="M3 1h4v22H3z M7 1h9v3H7z M7 6h7v3H7z M7 11h9v3H7z" fill="currentColor" />
    <path d="M0 19c3-2 5 2 10 0s7-2 10 0v5H0z" fill="var(--level-bright)" />
  </svg>;
}

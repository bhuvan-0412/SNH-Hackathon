import qrcode from 'qrcode-generator';
import { useEffect, useRef, useState } from 'react';
import { CarryError, fromText, newCode, seal, toText, unseal, type Capsule } from '../shared/capsule.ts';
import type { Receipt } from '../shared/resume.ts';
import type { Replica } from './replica.ts';

/** Beyond this a QR has cells too fine for an ordinary phone camera to read off a screen. */
const QR_LIMIT = 1800;
const say = (e: unknown) => (e instanceof CarryError ? e.message : 'Something went wrong. Nothing was changed; try again.');

/** Only what the unsynced work touches, so it has a chance of fitting in a QR. */
function compact(c: Capsule): Capsule {
  const touched = new Set(c.ops.map((o) => o.key.replace(/^draft\//, '')));
  return {
    ...c,
    fields: Object.fromEntries(Object.entries(c.fields).filter(([key]) =>
      key === 'place/here' || touched.has(key.replace(/^draft\//, '')))),
  };
}

function Qr({ text }: { text: string }) {
  const qr = qrcode(0, 'L');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  let path = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
  // Whole pixels per cell, and the whole code on screen at once, or cameras struggle.
  const room = Math.min(innerWidth - 80, innerHeight * 0.68, 600);
  const size = (n + 8) * Math.max(2, Math.floor(room / (n + 8)));
  // Always dark on white, whatever the theme, or cameras will not read it.
  return <svg className="qr" width={size} height={size} role="img" aria-label="QR code holding your work" viewBox={`-4 -4 ${n + 8} ${n + 8}`} shapeRendering="crispEdges">
    <rect x="-4" y="-4" width={n + 8} height={n + 8} fill="#fff" /><path d={path} fill="#000" /></svg>;
}

type Packed = { code: string; file: string; link: string | null; count: number };

export function CarryDialog(p: { replica: Replica; incoming: string | null; layout: 'side' | 'sheet'; close: () => void; arrived: (r: Receipt | null) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<'out' | 'in'>(p.incoming ? 'in' : 'out');
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="receipt carry" onClose={p.close} aria-labelledby="carry-title">
    <h2 id="carry-title">{tab === 'out' ? 'Carry work to another device' : 'Bring work here'}</h2>
    {tab === 'out' ? <Out replica={p.replica} /> : <In {...p} done={(r) => { p.arrived(r); ref.current?.close(); }} />}
    <div className="actions row">
      <button className="plain" onClick={() => setTab(tab === 'out' ? 'in' : 'out')}>
        {tab === 'out' ? 'Bring work here instead' : 'Carry work from here instead'}</button>
      <button onClick={() => ref.current?.close()}>Close</button>
    </div>
  </dialog>;
}

function Out({ replica }: { replica: Replica }) {
  const [packed, setPacked] = useState<Packed | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => { if (packed) URL.revokeObjectURL(packed.file); }, [packed]);

  const make = async () => {
    setBusy(true);
    setError('');
    try {
      const capsule = await replica.pack();
      const code = newCode();
      const sealed = await seal(capsule, code);
      const link = `${location.origin}/#carry=${toText(await seal(compact(capsule), code))}`;
      setPacked({
        code, count: capsule.ops.length, link: link.length <= QR_LIMIT ? link : null,
        file: URL.createObjectURL(new Blob([sealed], { type: 'application/octet-stream' })),
      });
    } catch (e) { setError(say(e)); }
    setBusy(false);
  };

  if (!packed) return <div className="stack">
    <p>{replica.online
      ? 'You are online, so your other devices get your work by themselves. Use this if the network is about to go.'
      : `${replica.pending} unsynced ${replica.pending === 1 ? 'change' : 'changes'} can move to another of your devices with no network.`}</p>
    {replica.queued.length > 0 && <p className="short">A queued dispatch travels too. After this it can no longer be cancelled.</p>}
    {error && <p className="short" role="alert">{error}</p>}
    <button className="primary" disabled={busy} onClick={() => void make()}>{busy ? 'Packing' : 'Make a carry code'}</button>
  </div>;

  return <div className={packed.link ? 'share' : ''}>{packed.link && <Qr text={packed.link} />}<div className="stack">
    <p>1. Type this code on the other device. Do not send it together with the file.</p>
    <p className="code" data-testid="code">{packed.code}</p>
    {packed.link
      ? <><p>2. Scan this with the other device, or save the file and move it over.</p>
          {/^(localhost|127\.|\[)/.test(location.hostname) && <small>Waypoint is running on this computer only, so another device cannot open this link. Use the file.</small>}</>
      : <p>2. There is too much for a QR code. Save the file and move it by cable, Bluetooth or memory card.</p>}
    <a className="button" href={packed.file} download="work.waypoint">Save file</a>
    <small>The other device must have opened Waypoint as {replica.me.user} before. Keep this one safe until both have synced; nothing here is deleted.
      Changes you make after this are not included.</small>
  </div></div>;
}

function In(p: { replica: Replica; incoming: string | null; layout: 'side' | 'sheet'; done: (r: Receipt | null) => void }) {
  const [sealed, setSealed] = useState<Uint8Array<ArrayBuffer> | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!p.incoming) return;
    try { setSealed(fromText(p.incoming)); } catch (e) { setError(say(e)); }
  }, [p.incoming]);

  const choose = async (file: File | undefined) => {
    setError('');
    setSealed(null);
    if (!file) return;
    if (file.size > 2_000_000) return setError('This file is too large to be carried work.');
    setSealed(new Uint8Array(await file.arrayBuffer()));
  };
  const take = async () => {
    if (!sealed) return;
    setBusy(true);
    setError('');
    try { p.done(await p.replica.unpack(await unseal(sealed, code), p.layout)); } catch (e) { setError(say(e)); }
    setBusy(false);
  };

  return <form className="stack" onSubmit={(e) => { e.preventDefault(); void take(); }}>
    {p.incoming && sealed ? <p>Your work is in the link you opened. Type the code shown on the other device.</p>
      : <label className="field">The file from the other device
          <input type="file" accept=".waypoint" onChange={(e) => void choose(e.target.files?.[0])} /></label>}
    <label className="field">Code
      <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ABCDE-FGHJK" /></label>
    {error && <p className="short" role="alert">{error}</p>}
    <button className="primary" disabled={busy || !sealed || code.trim() === ''}>{busy ? 'Opening' : 'Bring it here'}</button>
  </form>;
}

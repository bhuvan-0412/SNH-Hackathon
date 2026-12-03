import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App, Mark } from './App.tsx';
import { Replica } from './replica.ts';
import { Tour } from './Tour.tsx';
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow-condensed/latin-600.css';
import './style.css';

// ?device=tablet makes this tab act as a separate device, for showing two side by side.
const params = new URLSearchParams(location.search);
const alias = params.get('device')?.replace(/[^a-z0-9]/gi, '').slice(0, 20) ?? '';
// ?space=… is a private sandbox: its own plan on the server and its own storage here.
const space = /^[a-z0-9]{6,24}$/.test(params.get('space') ?? '') ? params.get('space')! : '';
const prefix = space ? `waypoint:${space}:${alias}:` : `waypoint:${alias}:`;
// Inside the guided tour each device is a frame that signs itself in and can be driven by the tour.
const framed = params.get('frame') === '1' && window.parent !== window;
const autoUser = framed ? params.get('as') : null;
/** What the tour may do to a device: cut its network, or make it die without a tidy close. */
export interface DemoHooks { replica: Replica; hold: (off: boolean) => void; crash: () => void }
let crashed = false;

function deviceLabel(): string {
  if (alias) return alias[0]!.toUpperCase() + alias.slice(1);
  if (/Mobi/i.test(navigator.userAgent)) return 'Phone';
  return navigator.maxTouchPoints > 1 && /Android|Mac/.test(navigator.userAgent) ? 'Tablet' : 'Laptop';
}
function deviceId(): string {
  const id = localStorage.getItem(`${prefix}device`) ?? crypto.randomUUID();
  localStorage.setItem(`${prefix}device`, id);
  return id;
}

/** Two tabs sharing one outbox would overwrite each other, so only one tab is live at a time. */
function holdDevice(name: string, steal: boolean, onLost: () => void): Promise<(() => void) | null> {
  return new Promise((resolve) => {
    navigator.locks
      .request(name, steal ? { steal: true } : { ifAvailable: true }, (lock) => {
        if (!lock) { resolve(null); return; }
        return new Promise<void>((release) => resolve(release));
      })
      .catch(onLost);
  });
}

/** Carried work arrives after the #, which browsers never send to a server. Take it out of the address at once. */
function takeCarried(): string | null {
  const found = /^#carry=([\w-]+)$/.exec(location.hash)?.[1] ?? null;
  if (location.hash.startsWith('#carry=')) history.replaceState(null, '', location.pathname + location.search);
  return found;
}

type Phase = { t: 'sign-in' } | { t: 'opening' } | { t: 'elsewhere' } | { t: 'ready'; replica: Replica } | { t: 'failed' };

function Root() {
  const [session, setSession] = useState<{ user: string; token: string } | null>(() =>
    JSON.parse(localStorage.getItem(`${prefix}session`) ?? 'null'));
  const [phase, setPhase] = useState<Phase>({ t: 'opening' });
  const [incoming, setIncoming] = useState(takeCarried);
  useEffect(() => {
    const arrived = () => { const c = takeCarried(); if (c) setIncoming(c); };
    addEventListener('hashchange', arrived);
    return () => removeEventListener('hashchange', arrived);
  }, []);
  const [steal, setSteal] = useState(0);

  useEffect(() => {
    if (!session) { setPhase({ t: 'sign-in' }); return; }
    setPhase({ t: 'opening' });
    let gone = false;
    let release: (() => void) | null = null;
    const replica = new Replica(
      { ...session, deviceId: deviceId(), label: deviceLabel() },
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/sync${space ? `?space=${space}` : ''}`,
    );
    let opening: Promise<void> | null = null;
    const stop = async () => { gone = true; await opening?.catch(() => {}); await replica.stop(); };
    void (async () => {
      release = await holdDevice(`${prefix}${session.user}`, steal > 0, () => { void stop(); setPhase({ t: 'elsewhere' }); });
      if (!release) return setPhase({ t: 'elsewhere' });
      if (gone) return release();
      opening = replica.open();
      await opening;
      if (gone) return;
      setPhase({ t: 'ready', replica });
      if (framed) (window as unknown as { waypointDemo: DemoHooks }).waypointDemo = {
        replica, hold: (off) => replica.hold(off), crash: () => { crashed = true; },
      };
    })().catch(() => setPhase({ t: 'failed' }));

    const offline = () => replica.networkLost();
    const back = () => replica.networkBack();
    const leaving = () => { if (!crashed) replica.leaving(); };
    addEventListener('offline', offline);
    addEventListener('online', back);
    addEventListener('pagehide', leaving);
    return () => {
      removeEventListener('offline', offline);
      removeEventListener('online', back);
      removeEventListener('pagehide', leaving);
      void stop().then(() => release?.());
    };
  }, [session, steal]);

  const signOut = () => { localStorage.removeItem(`${prefix}session`); setSession(null); };
  const signIn = async (user: string) => {
    const res = await fetch('/api/sign-in', { method: 'POST', body: JSON.stringify({ user, ...(space ? { space } : {}) }) });
    if (!res.ok) throw new Error('sign-in failed');
    const next = { user, token: ((await res.json()) as { token: string }).token };
    localStorage.setItem(`${prefix}session`, JSON.stringify(next));
    setSession(next);
  };

  switch (phase.t) {
    case 'ready': return <App replica={phase.replica} signOut={signOut} incoming={incoming} />;
    case 'sign-in': return <SignIn signIn={signIn} auto={autoUser} />;
    case 'elsewhere':
      return <Gate title="Waypoint is open in another tab">
        <p>Your work is safe there. You can move it here instead.</p>
        <button className="primary" onClick={() => setSteal((n) => n + 1)}>Use Waypoint here</button>
      </Gate>;
    case 'failed':
      return <Gate title="Waypoint could not open its storage">
        <p>This browser is blocking saved data, so unsaved work could not be kept. Allow storage and reload.</p>
      </Gate>;
    default: return <Gate title="Finding your place"><p>Checking what changed while you were away.</p></Gate>;
  }
}

function Gate(props: { title: string; children: React.ReactNode }) {
  return <main className="gate"><p className="brand"><Mark />Waypoint</p><h1>{props.title}</h1>{props.children}</main>;
}

const VERDICTS: [string, string, string][] = [
  ['exact', 'Exact', 'Back as it was, and still true. The unsaved driver note is back.'],
  ['adapted', 'Adapted', 'Fitted to this device. The laptop’s side panel is a sheet on the tablet.'],
  ['recomputed', 'Recomputed', 'Its inputs changed, so it was redone. The what-if was 46 left; now 34 short.'],
  ['needs-you', 'Needs you', 'Someone changed it too. Ravi saved 80 while your 120 was unsaved.'],
  ['withheld', 'Withheld', 'Kept, but you may no longer act on it. Your editing was taken away.'],
  ['unfinished', 'Unfinished', 'A multi-step action stopped part-way. 1 of 2 trucks sent.'],
];

/** A river gauge staff, drawn: painted E marks, metre numbers, a danger line and the water. */
function Staff() {
  const marks = Array.from({ length: 9 }, (_, i) => {
    const y = 30 + i * 40;
    const left = i % 2 === 0;
    const x = left ? 58 : 94;
    const teeth = left ? 66 : 70;
    return <g key={i}>
      <rect x={x} y={y} width="8" height="26" />
      {[0, 10, 20].map((d) => <rect key={d} x={teeth} y={y + d} width="24" height="6" />)}
    </g>;
  });
  return <svg className="staff" viewBox="0 0 220 420" role="img" aria-label="A river gauge staff with the water level and a marker where you left off">
    <rect x="50" y="14" width="64" height="392" rx="2" className="board" />
    <g className="paint">{marks}</g>
    {[3, 2, 1].map((m, i) => <text key={m} x="38" y={42 + i * 120} className="metre">{m}</text>)}
    <line x1="40" x2="124" y1="112" y2="112" className="danger" />
    <text x="128" y="116" className="label danger-label">danger</text>
    <defs>
      {['river', 'crest'].map((id) => <linearGradient key={id} id={id} x1="-40" x2="60" y1="0" y2="0" gradientUnits="userSpaceOnUse">
        <stop offset="0" className={`${id}-stop`} stopOpacity="0" /><stop offset="1" className={`${id}-stop`} />
      </linearGradient>)}
    </defs>
    <g className="river">
      <path d="M-40 296 C-10 286 10 306 42 296 S94 286 124 296 S170 306 200 296 S250 286 280 296 S330 306 360 296 V420 H-40 Z" className="water" fill="url(#river)" />
      <path d="M-40 296 C-10 286 10 306 42 296 S94 286 124 296 S170 306 200 296 S250 286 280 296 S330 306 360 296" className="crest" stroke="url(#crest)" />
    </g>
    <g className="here">
      <path d="M116 206 l10 -9 h94 v18 h-94 z" />
      <text x="130" y="210" className="label">you left here</text>
    </g>
  </svg>;
}

function SignIn({ signIn, auto }: { signIn: (user: string) => Promise<void>; auto: string | null }) {
  const [error, setError] = useState(false);
  const go = (user: string) => { setError(false); signIn(user).catch(() => setError(true)); };
  useEffect(() => { if (auto === 'Asha' || auto === 'Ravi') go(auto); }, []);
  return <main className="front">
    <section className="hero">
      <div className="pitch">
        <p className="brand"><Mark />Waypoint</p>
        <h1>Leave on one device. Carry on from another, and see what changed while you were away.</h1>
        <p className="lede">A flood-relief planner for bad networks. Waypoint rebuilds your whole place: the step, the shelter,
          unsaved typing, a half-done calculation, half-sent trucks. Then it checks every piece against what is true now,
          and tells you on a Resume Receipt.</p>
        <div className="enter">
          <a className="button primary" href="/tour">Take the guided tour</a>
          <button onClick={() => go('Asha')}>Continue as Asha, lead</button>
          <button onClick={() => go('Ravi')}>Continue as Ravi, planner</button>
        </div>
        <p className="fine">The tour runs two devices side by side in your own private copy, about three minutes.
          Signing in uses the shared demo plan. No password.</p>
        {error && <p role="alert" className="short">Could not reach the server. Try again when you are connected.</p>}
      </div>
      <Staff />
    </section>
    <section className="verdicts" aria-labelledby="verdicts-title">
      <h2 id="verdicts-title">Every resume comes with a receipt</h2>
      <p className="quiet">Restoring old state blindly is how work gets lost: a stale number overwrites a newer one,
        a sum goes out of date, a truck goes twice. So each piece gets a verdict.</p>
      <dl>{VERDICTS.map(([k, name, text]) => <div key={k} className={k}><dt><span className="tag">{name}</span></dt><dd>{text}</dd></div>)}</dl>
    </section>
    <section className="survives" aria-labelledby="survives-title">
      <h2 id="survives-title">What it survives</h2>
      <ul>
        <li><strong>A lost signal.</strong> Work is kept on the device and syncs when the network returns.</li>
        <li><strong>A dead battery.</strong> Every keystroke is stored before it is sent; other devices are warned about edits stranded on it.</li>
        <li><strong>Two people, one figure.</strong> Neither is silently overwritten. Someone chooses.</li>
        <li><strong>A change of hands.</strong> Hand your place and unsaved work to a teammate at the end of a shift.</li>
        <li><strong>A change of permissions.</strong> The server rechecks every save; refused work is kept, never dropped.</li>
        <li><strong>No network at all.</strong> Carry work to your other device by an encrypted QR code or file.</li>
      </ul>
    </section>
    <footer className="foot"><a href="https://github.com/bhuvan-0412/SNH-Hackathon">Source and README</a> · Built for SNH'26, problem SNH-WD-01</footer>
  </main>;
}

// The page itself must open with no network. Development builds skip this so edits show up.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.storage?.persist?.().catch(() => {});
}

createRoot(document.getElementById('root')!).render(location.pathname === '/tour' ? <Tour /> : <Root />);

// A second mount over a live replica is never safe, so edits here reload the page.
import.meta.hot?.dispose(() => location.reload());

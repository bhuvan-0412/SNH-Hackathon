import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { Replica } from './replica.ts';
import { Tour } from './Tour.tsx';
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
  return <main className="gate"><h1>{props.title}</h1>{props.children}</main>;
}

function SignIn({ signIn, auto }: { signIn: (user: string) => Promise<void>; auto: string | null }) {
  const [error, setError] = useState(false);
  const go = (user: string) => { setError(false); signIn(user).catch(() => setError(true)); };
  useEffect(() => { if (auto === 'Asha' || auto === 'Ravi') go(auto); }, []);
  return <Gate title="Waypoint">
    <p>Plan and dispatch flood relief. Leave any time, on any device, and carry on where you were.</p>
    <button className="primary" onClick={() => go('Asha')}>Continue as Asha, lead</button>
    <button onClick={() => go('Ravi')}>Continue as Ravi, planner</button>
    <p className="quiet">Demo sign-in: no password.</p>
    {error && <p role="alert">Could not reach the server. Try again when you are connected.</p>}
  </Gate>;
}

// The page itself must open with no network. Development builds skip this so edits show up.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.storage?.persist?.().catch(() => {});
}

createRoot(document.getElementById('root')!).render(location.pathname === '/tour' ? <Tour /> : <Root />);

// A second mount over a live replica is never safe, so edits here reload the page.
import.meta.hot?.dispose(() => location.reload());

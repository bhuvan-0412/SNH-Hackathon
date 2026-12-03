import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { whatIfLeft } from '../shared/domain.ts';
import { stockOf } from '../shared/resume.ts';
import type { DemoHooks } from './main.tsx';

/**
 * The guided tour: real devices in frames, each its own copy of Waypoint with its own storage,
 * all in a sandbox nobody else can see. Every step does something real to one of them.
 */
type Kind = 'laptop' | 'tablet' | 'phone';
const DEVICE: Record<Kind, { w: number; h: number; who: string; name: string }> = {
  laptop: { w: 1024, h: 700, who: 'Asha', name: 'Asha’s laptop' },
  tablet: { w: 820, h: 1060, who: 'Asha', name: 'Asha’s tablet' },
  phone: { w: 390, h: 800, who: 'Ravi', name: 'Ravi’s phone' },
};
const WATER = 'alloc/s3/water';

type Hooks = DemoHooks & { doc: Document };
type Run = (d: { left: () => Promise<Hooks>; right: () => Promise<Hooks>; swap: (k: Kind | 'dead') => Promise<void> }) => Promise<void>;
interface Step { title: string; says: string; button: string; look: string; run: Run }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(get: () => T | null | undefined | false, ms = 15_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) {
    const v = get();
    if (v) return v;
  }
  throw new Error('timed out');
}
const settled = (h: Hooks) => until(() => h.replica.online && h.replica.pending === 0);
const press = async (h: Hooks, name: string) =>
  (await until(() => [...h.doc.querySelectorAll('button')].find((b) => b.textContent?.trim() === name))).click();

const STEPS: Step[] = [
  {
    title: 'Asha plans on her laptop',
    says: 'She opens Market Yard, types 120 crates of water and a note for the driver, and tries a what-if: every shelter gets 70% of its water. Nothing is saved yet.',
    button: 'Plan for Market Yard',
    look: 'The water field and the note both say Unsaved. The what-if shows 46 crates left.',
    run: async ({ left }) => {
      const l = await left();
      const r = l.replica;
      r.setPlace({ stage: 'Allocate', shelter: 's3', focus: WATER, layout: 'side',
        whatIf: { item: 'water', percent: 70, left: whatIfLeft('water', 70, stockOf(r.view, 'water')) } });
      r.setDraft('note/s3', 'North gate only. Main road is flooded.');
      r.setDraft(WATER, '120');
      await settled(l);
    },
  },
  {
    title: 'The laptop loses its signal',
    says: 'Asha keeps working: 150 food packs for Market Yard. The laptop cannot reach anyone.',
    button: 'Cut the laptop’s network',
    look: 'The laptop’s header says Offline and counts the changes kept on the device.',
    run: async ({ left }) => {
      const l = await left();
      l.hold(true);
      l.replica.setDraft('alloc/s3/food', '150');
    },
  },
  {
    title: 'Meanwhile, Ravi changes things',
    says: 'On his phone, Ravi saves 80 crates of water for Market Yard, and corrects the water stock from 400 to 320.',
    button: 'Ravi saves 80 and corrects stock',
    look: 'Ravi’s phone shows 80 saved. The offline laptop has no way to know.',
    run: async ({ right }) => {
      const p = await right();
      p.replica.setPlace({ stage: 'Allocate', shelter: 's3', focus: null, layout: 'sheet' });
      p.replica.save(WATER, 80);
      p.replica.save('stock/water', 320);
      await settled(p);
    },
  },
  {
    title: 'The laptop’s battery dies',
    says: 'No tidy close, no last sync. Asha picks up her tablet.',
    button: 'Kill the laptop',
    look: 'The Resume Receipt. Same step. The side panel became a sheet. The what-if was recomputed: 46 left is now 34 short. Ravi’s 80 crossed her unsaved 120, so it needs her. Her note is back. And a warning: the laptop died holding edits that never arrived.',
    run: async ({ left, swap }) => {
      (await left()).crash();
      await swap('dead');
      await sleep(1400);
      await swap('tablet');
      const t = await left();
      await until(() => t.doc.querySelector('dialog[open]'));
    },
  },
  {
    title: 'Asha settles the clash',
    says: 'She has seen exactly why the two figures differ, and keeps hers.',
    button: 'Keep Asha’s 120',
    look: 'Both devices now show 120. Ravi’s 80 was replaced on purpose, never silently.',
    run: async ({ left }) => {
      const t = await left();
      await press(t, 'Carry on');
      t.replica.settle(WATER, 120);
      await settled(t);
    },
  },
  {
    title: 'Shift over: Asha hands over to Ravi',
    says: 'Her place and her unsaved note go to Ravi with a message. They leave her devices.',
    button: 'Hand over to Ravi',
    look: 'Ravi’s phone shows what Asha was doing, checked against his own permissions and fitted to his screen.',
    run: async ({ left, right }) => {
      const t = await left();
      t.replica.handOver('Ravi', 'Shift over. Market Yard still needs its food figure.');
      await settled(t);
      const p = await right();
      await until(() => p.replica.incoming.length > 0);
      await press(p, 'Look');
    },
  },
  {
    title: 'Ravi takes over',
    says: 'One tap. Asha sees that he took it.',
    button: 'Take over',
    look: 'Ravi is on Market Yard with Asha’s note, ready to save. Asha’s tablet says Ravi took over.',
    run: async ({ right }) => {
      const p = await right();
      await press(p, 'Take over');
      await settled(p);
    },
  },
  {
    title: 'Asha stops Ravi editing',
    says: 'Permissions change while work is in someone’s hands.',
    button: 'Revoke Ravi’s editing',
    look: 'Ravi can still see everything and his unsaved note is kept, but the server will refuse any save from him.',
    run: async ({ left }) => {
      const t = await left();
      t.replica.setRole('Ravi', 'viewer');
      await sleep(300);
    },
  },
];

interface Saved { space: string; step: number; left: Kind }
const KEY = 'waypoint:tour';
const fresh = (): Saved => ({
  space: Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join(''),
  step: 0, left: 'laptop',
});

export function Tour() {
  const [saved, setSaved] = useState<Saved>(() => {
    try { return JSON.parse(sessionStorage.getItem(KEY) ?? '') as Saved; } catch { return fresh(); }
  });
  const [left, setLeft] = useState<Kind | 'dead'>(saved.left);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { sessionStorage.setItem(KEY, JSON.stringify({ ...saved, left: left === 'dead' ? 'tablet' : left })); }, [saved, left]);
  const leftFrame = useRef<HTMLIFrameElement>(null);
  const rightFrame = useRef<HTMLIFrameElement>(null);
  const hooks = (f: RefObject<HTMLIFrameElement | null>) => async (): Promise<Hooks> => {
    const w = await until(() => {
      const win = f.current?.contentWindow as (Window & { waypointDemo?: DemoHooks }) | null;
      return win?.waypointDemo && win;
    }, 30_000);
    return { ...w.waypointDemo!, doc: w.document };
  };
  const swap = async (k: Kind | 'dead') => { setLeft(k); await sleep(50); };

  const go = async () => {
    const step = STEPS[saved.step];
    if (!step) return;
    setBusy(true);
    setError('');
    try {
      await step.run({ left: hooks(leftFrame), right: hooks(rightFrame), swap });
      setSaved((s) => ({ ...s, step: s.step + 1 }));
    } catch {
      setError('That step did not finish. The devices may still be opening; try again, or start over.');
    }
    setBusy(false);
  };
  const restart = () => { setSaved(fresh()); setLeft('laptop'); setError(''); };
  const done = saved.step >= STEPS.length;

  return <div className="tour">
    <header className="top tourbar">
      <a className="brand" href="/">Waypoint</a>
      <span className="tour-what">Guided tour, in a private copy of the plan</span>
      <a className="plain-link" href="/">Sign in yourself</a>
    </header>
    <div className="tour-body">
      <aside className="script" aria-label="Tour steps">
        <h1>Two devices, one person, then two people</h1>
        <p className="quiet">Each button below does something real to one of the devices. You can also click inside either device at any time.</p>
        <ol className="steps">{STEPS.map((s, i) => {
          const state = i < saved.step ? 'done' : i === saved.step ? 'now' : 'later';
          return <li key={s.title} className={state} aria-current={state === 'now' ? 'step' : undefined}>
            <h2>{s.title}</h2>
            {state !== 'later' && <p>{s.says}</p>}
            {state === 'now' && <button className="primary" disabled={busy} onClick={() => void go()}>{busy ? 'Working' : s.button}</button>}
            {state === 'done' && <p className="look"><strong>Look:</strong> {s.look}</p>}
          </li>;
        })}</ol>
        {error && <p className="short" role="alert">{error}</p>}
        {done && <p className="finale">That is the whole story: work survived a lost signal, a dead battery, a clash, a change of hands and a change of permissions, and every step was explained, not hidden.</p>}
        <button className="plain" onClick={restart}>Start over</button>
      </aside>
      <div className="stage-devices" key={saved.space}>
        <Device kind={left === 'dead' ? 'laptop' : left} dead={left === 'dead'} space={saved.space} frame={leftFrame} />
        <Device kind="phone" dead={false} space={saved.space} frame={rightFrame} />
      </div>
    </div>
  </div>;
}

function Device({ kind, dead, space, frame }: { kind: Kind; dead: boolean; space: string; frame: RefObject<HTMLIFrameElement | null> }) {
  const d = DEVICE[kind];
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  useLayoutEffect(() => {
    const o = new ResizeObserver(([e]) => setScale(Math.min(1, e!.contentRect.width / d.w)));
    o.observe(box.current!);
    return () => o.disconnect();
  }, [d.w]);
  return <figure className={`device ${kind}`}>
    <figcaption>{d.name}</figcaption>
    <div className="screen" ref={box} style={{ height: d.h * scale }}>
      {!dead && <iframe key={kind} ref={frame} title={d.name} src={`/?space=${space}&device=${kind}&as=${d.who}&frame=1`}
        style={{ width: d.w, height: d.h, transform: `scale(${scale})` }} />}
      {dead && <div className="dead" role="status">Battery died</div>}
    </div>
  </figure>;
}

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
/** `on` is the device the step acts on, which the tour highlights. */
/** `see` is the device its "What to notice" line is about. */
interface Step { title: string; says: string; button: string; look: string; see: 'left' | 'right' | 'both'; on: 'left' | 'right'; run: Run }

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
    says: 'She types 120 water crates and a note for Market Yard, and tries a what-if. Nothing is saved yet.',
    button: 'Plan for Market Yard',
    look: 'Laptop: the water and note fields both say Unsaved, and the what-if is worked out below them.',
    see: 'left',
    on: 'left',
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
    says: 'She keeps working offline: 150 food packs.',
    button: 'Cut the laptop’s network',
    look: 'Laptop: the header turns amber and counts the changes kept on the device.',
    see: 'left',
    on: 'left',
    run: async ({ left }) => {
      const l = await left();
      l.hold(true);
      l.replica.setDraft('alloc/s3/food', '150');
    },
  },
  {
    title: 'Meanwhile, Ravi changes things',
    says: 'On his phone, Ravi saves 80 water crates for Market Yard and lowers the water stock to 320.',
    button: 'Ravi saves 80 and corrects stock',
    look: 'Phone: 80 is saved. The offline laptop cannot know.',
    see: 'right',
    on: 'right',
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
    says: 'Asha picks up her tablet instead.',
    button: 'Kill the laptop',
    look: 'Tablet: the Resume Receipt. Ravi’s 80 crossed her unsaved 120. The what-if was redone and is now 34 short. Her note is back. And it warns that the laptop died holding edits.',
    see: 'left',
    on: 'left',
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
    says: 'She keeps her 120.',
    button: 'Keep Asha’s 120',
    look: 'Both devices show 120. Ravi’s 80 was replaced on purpose, not silently.',
    see: 'both',
    on: 'left',
    run: async ({ left }) => {
      const t = await left();
      await press(t, 'Carry on');
      t.replica.settle(WATER, 120);
      await settled(t);
    },
  },
  {
    title: 'Shift over: Asha hands over to Ravi',
    says: 'Her place and her unsaved note go to Ravi.',
    button: 'Hand over to Ravi',
    look: 'Phone: Ravi sees what Asha was doing, checked against his own permissions.',
    see: 'right',
    on: 'left',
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
    says: 'One tap on his phone.',
    button: 'Take over',
    look: 'Phone: Ravi is on Market Yard with Asha’s note. The tablet says Ravi took over.',
    see: 'right',
    on: 'right',
    run: async ({ right }) => {
      const p = await right();
      await press(p, 'Take over');
      await settled(p);
    },
  },
  {
    title: 'Asha stops Ravi editing',
    says: 'Permissions can change while work is in someone’s hands.',
    button: 'Revoke Ravi’s editing',
    look: 'Phone: Ravi can still look, and his unsaved note is kept, but the server refuses his saves.',
    see: 'right',
    on: 'left',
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
  const [reset, setReset] = useState(false);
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
    if (!step || busy) return;
    setBusy(true);
    setError('');
    setReset(false);
    try {
      await step.run({ left: hooks(leftFrame), right: hooks(rightFrame), swap });
      setSaved((s) => ({ ...s, step: s.step + 1 }));
      // Stacked layout: the devices sit below the steps, so bring the one to look at into view.
      if (matchMedia('(max-width: 1100px)').matches) {
        document.querySelector(`.stage-devices .device:nth-child(${step.see === 'right' ? 2 : 1})`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch {
      setError('That step did not finish. The devices may still be opening; try again, or start over.');
    }
    setBusy(false);
  };
  const restart = () => { setSaved(fresh()); setLeft('laptop'); setError(''); };
  // A restarted server forgets old sandboxes, so a tour reopened later finds its devices'
  // sign-ins refused. Then the tour starts again in a new sandbox instead of looking broken.
  useEffect(() => {
    const t = setInterval(() => {
      const gone = [leftFrame, rightFrame].some((f) =>
        (f.current?.contentWindow as (Window & { waypointDemo?: DemoHooks }) | null)?.waypointDemo?.replica.denied);
      if (gone) { setReset(true); restart(); }
    }, 500);
    return () => clearInterval(t);
  }, []);
  const done = saved.step >= STEPS.length;
  const now = STEPS[saved.step];
  const last = STEPS[saved.step - 1];

  return <div className="tour">
    <header className="top tourbar">
      <a className="brand" href="/">Waypoint</a>
      <span className="tour-what">Guided tour</span>
      <a className="plain-link" href="/">Sign in yourself</a>
    </header>
    <div className="tour-body">
      <aside className="script" aria-label="Tour steps">
        <p className="progress">{done ? 'Tour complete' : `Step ${saved.step + 1} of ${STEPS.length}`}</p>
        <ol className="progress-bar" aria-hidden="true">{STEPS.map((x, i) =>
          <li key={x.title} className={i < saved.step ? 'done' : i === saved.step ? 'now' : ''} />)}</ol>
        {now && <section className="current" aria-current="step">
          <h1>{now.title}</h1>
          <p>{now.says}</p>
          <button className="primary" aria-disabled={busy} onClick={() => void go()}>{busy ? 'Working' : now.button}</button>
        </section>}
        {last && <section className="notice-box" aria-live="polite">
          <h2>What to notice</h2>
          <p>{last.look}</p>
        </section>}
        {reset && <p className="quiet" role="status">The demo server had restarted, so the tour started again.</p>}
        {error && <p className="short" role="alert">{error}</p>}
        {done && <p className="finale">Done. Work survived a lost signal, a dead battery, a clash, a change of hands and a change of permissions, and each time you were told what happened.</p>}
        <details className="all-steps">
          <summary>Show all {STEPS.length} steps</summary>
          <ol className="steps">{STEPS.map((x, i) => <li key={x.title} className={i < saved.step ? 'done' : i === saved.step ? 'now' : 'later'}>{x.title}</li>)}</ol>
        </details>
        <p className="quiet">Everything here is real and private to you. You can also click inside either device.</p>
        <button className="plain" onClick={restart}>Start over</button>
      </aside>
      <div className="stage-devices" key={saved.space} data-focus={last ? (last.see === 'both' ? 'none' : last.see) : now?.on ?? 'none'}>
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

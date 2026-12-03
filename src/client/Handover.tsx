import { useEffect, useRef, useState } from 'react';
import { SHELTERS } from '../shared/domain.ts';
import type { Replica } from './replica.ts';

/** Give a teammate where you are and everything you have not saved, for example at the end of a shift. */
export function HandOverDialog({ replica, close }: { replica: Replica; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const others = replica.members.filter((m) => m.user !== replica.me.user);
  const [to, setTo] = useState(others[0]?.user ?? '');
  const [note, setNote] = useState('');
  const unsaved = Object.entries(replica.view)
    .filter(([k, f]) => k.startsWith('draft/') && f.current.value !== null && !f.rivals.length).length;
  const { stage, shelter } = replica.place;
  const where = [stage, stage !== 'Dispatch' && SHELTERS.find((s) => s.id === shelter)?.name].filter(Boolean).join(', ');
  return <dialog ref={ref} className="receipt handover" onClose={close} aria-labelledby="handover-title">
    <h2 id="handover-title">Hand over to a teammate</h2>
    <form className="stack" onSubmit={(e) => { e.preventDefault(); replica.handOver(to, note); ref.current?.close(); }}>
      <p>They get where you are ({where}) and {unsaved === 0 ? 'nothing unsaved' : `${unsaved} unsaved ${unsaved === 1 ? 'thing' : 'things'}`}.
        {unsaved > 0 && ' The unsaved work moves to them and leaves your devices.'} They see it checked against their own permissions.</p>
      {others.length === 0 ? <p className="short">Nobody else is on this plan yet. Connect once to see your team.</p>
        : <fieldset className="people"><legend>Who takes over</legend>
            {others.map((m) => <label key={m.user} className="check">
              <input type="radio" name="to" value={m.user} checked={to === m.user} onChange={() => setTo(m.user)} />
              {m.user}, {m.role}</label>)}
          </fieldset>}
      <label className="field">Note for them <small>optional</small>
        <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="actions row">
        <button type="button" className="plain" onClick={() => ref.current?.close()}>Cancel</button>
        <button className="primary" disabled={!to}>{to ? `Hand over to ${to}` : 'Hand over'}</button>
      </div>
    </form>
  </dialog>;
}

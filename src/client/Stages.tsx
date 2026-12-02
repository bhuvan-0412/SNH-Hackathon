import { CHECKS, checkState, dispatchProblem, isLocked, manifestOf, plannedTrucks, sentManifest, stockAfterSent, TRUCKS, truckName, truckOf, unrouted, type Check, type DispatchProblem, type Manifest, type Truck } from '../shared/dispatch.ts';
import { ITEMS, ITEM_NAME, SHELTERS, canEdit } from '../shared/domain.ts';
import { describeKey, draftOf, show } from '../shared/resume.ts';
import { Choose, time } from './App.tsx';
import type { Replica } from './replica.ts';

type Props = { replica: Replica; pick: (id: string) => void };

export function RouteStage({ replica, pick }: Props) {
  const { view, role } = replica;
  return <table>
    <thead><tr><th scope="col">Shelter</th><th scope="col">Water / food / medical</th><th scope="col">Truck</th></tr></thead>
    <tbody>{SHELTERS.map((s) => {
      const key = `route/${s.id}`;
      const locked = isLocked(view, s.id);
      return <tr key={s.id} className={replica.place.shelter === s.id ? 'picked' : ''}>
        <th scope="row"><button className="plain" onClick={() => pick(s.id)}>{s.name}</button>{locked && <small>already left</small>}</th>
        <td>{ITEMS.map((i) => show(view[`alloc/${s.id}/${i}`]?.current.value ?? 0)).join(' / ')}</td>
        <td>{view[key]?.rivals.length
          ? <Choose field={key} replica={replica} disabled={!canEdit(role) || locked} />
          : <select aria-label={`Truck for ${s.name}`} value={truckOf(view, s.id)} disabled={!canEdit(role) || locked}
              onChange={(e) => replica.save(key, e.target.value)}>
              <option value="">No truck</option>
              {TRUCKS.map((t) => <option key={t} value={t} disabled={!!sentManifest(view, t)}>{truckName(t)}</option>)}
            </select>}</td>
      </tr>;
    })}</tbody>
  </table>;
}

function Load({ load }: { load: Manifest }) {
  return <ul className="load">{load.map((m) => <li key={m.shelter}>
    <strong>{SHELTERS.find((s) => s.id === m.shelter)!.name}</strong>:{' '}
    {ITEMS.filter((i) => m[i] > 0).map((i) => `${m[i]} ${ITEM_NAME[i].toLowerCase()}`).join(', ')}
  </li>)}</ul>;
}

export function ReviewStage({ replica, pick }: Props) {
  const { view } = replica;
  const trucks = plannedTrucks(view);
  const problems: { text: string; shelter?: string }[] =
    unrouted(view).map((s) => ({ text: `${s.name} has a load but no truck.`, shelter: s.id }));
  for (const s of SHELTERS) for (const key of [...ITEMS.map((i) => `alloc/${s.id}/${i}`), `route/${s.id}`, `note/${s.id}`]) {
    if (view[key]?.rivals.length) problems.push({ text: `${describeKey(key)} has two values.`, shelter: s.id });
    if (draftOf(view, key)) problems.push({ text: `${describeKey(key)} has text you have not saved.`, shelter: s.id });
  }
  for (const i of ITEMS) {
    if (view[`stock/${i}`]?.rivals.length) problems.push({ text: `${ITEM_NAME[i]} in stock has two values. Choose one in Allocate.` });
    const wanted = trucks.filter((t) => !sentManifest(view, t))
      .reduce((n, t) => n + manifestOf(view, t).reduce((k, m) => k + m[i], 0), 0);
    const left = stockAfterSent(view, i) - wanted;
    if (left < 0) problems.push({ text: `${ITEM_NAME[i]}: the plan is ${-left} short.` });
  }
  return <>
    {problems.length > 0
      ? <ul className="problems">{problems.map((p, i) => <li key={i} className="row"><span>{p.text}</span>
          {p.shelter && <button onClick={() => pick(p.shelter!)}>Open</button>}</li>)}</ul>
      : <p>{trucks.length ? 'Nothing is in the way. The trucks can go.' : 'Give shelters a load and a truck first.'}</p>}
    {trucks.map((t) => <section key={t}><h2>{truckName(t)}{sentManifest(view, t) ? ', sent' : ''}</h2>
      <Load load={sentManifest(view, t) ?? manifestOf(view, t)} /></section>)}
  </>;
}

const PROBLEM: Record<DispatchProblem, string> = {
  'already-sent': 'Already sent.', 'plan-changed': 'Nothing to carry.',
  'in-conflict': 'Part of this load has two values. Choose one first.',
  'short-stock': 'There is not enough stock left for this load, or the stock count has two values.',
};

export function DispatchStage({ replica }: { replica: Replica }) {
  const { view } = replica;
  const trucks = plannedTrucks(view);
  const gone = trucks.filter((t) => sentManifest(view, t) && !replica.queued.includes(t)).length;
  if (!trucks.length) return <p>No truck has a load yet. Set amounts in Allocate and trucks in Route.</p>;
  return <>
    <p>{gone} of {trucks.length} trucks sent.</p>
    <ol className="trucks">{trucks.map((t) => <TruckCard key={t} truck={t} replica={replica} />)}</ol>
  </>;
}

function TruckCard({ truck, replica }: { truck: Truck; replica: Replica }) {
  const { view, role } = replica;
  const sent = sentManifest(view, truck);
  const queued = replica.queued.includes(truck);
  const load = sent ?? manifestOf(view, truck);
  const problem = sent ? null : dispatchProblem(view, truck, load);
  const checks = Object.keys(CHECKS) as Check[];
  const ready = checks.every((c) => checkState(view, truck, c) === 'done');
  const by = view[`sent/${truck}`]?.current;
  return <li data-truck={truck} className={queued ? 'waiting' : sent ? 'gone' : ''}>
    <div className="row"><h2>{truckName(truck)}</h2>
      <strong>{queued ? 'Waiting for confirmation' : sent ? `Sent by ${by!.user}, ${time(by!.at)}` : 'Not sent'}</strong></div>
    <Load load={load} />
    {queued && <>
      <p className="short">Hold this truck. It is not confirmed until the server has checked the load.</p>
      {replica.canCancel(truck) && <button onClick={() => replica.cancelDispatch(truck)}>Cancel</button>}
    </>}
    {!sent && <>
      {checks.map((c) => {
        const s = checkState(view, truck, c);
        return <label className="check" key={c}>
          <input type="checkbox" checked={s === 'done'} disabled={!canEdit(role)} onChange={(e) => replica.tick(truck, c, e.target.checked)} />
          {CHECKS[c]}{s === 'outdated' && <small className="short">The load changed. Check again.</small>}
        </label>;
      })}
      {problem && <p className="short">{PROBLEM[problem]}</p>}
      <button className="primary" disabled={!ready || !!problem || !canEdit(role)} onClick={() => replica.dispatch(truck)}>
        {replica.online ? `Send ${truckName(truck)}` : `Queue ${truckName(truck)} until online`}</button>
    </>}
  </li>;
}

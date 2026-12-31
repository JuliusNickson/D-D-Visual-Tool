import type { CombatCommand, CombatView } from '../../../../../shared/protocol'
import { blocker, doorUse, rulings, stateNames, type Door } from './doors'

export function DoorPanel({ view, doors, door, choose, place, name, locked, send }: {
  view: CombatView
  doors: Door[]
  door: Door | undefined
  choose: (id: string) => void
  place: (id: string) => string
  name: (id: string) => string
  locked: boolean
  send: (command: CombatCommand) => void
}) {
  if (!doors.length) return null
  const active = view.phase === 'active'
  const use = door && doorUse(view, door, name)
  const stuck = door?.state === 'open' && blocker(view, door)
  return <section className="targeting door-panel" aria-label="Doors">
    <fieldset disabled={locked}>
      <label>Door<select value={door?.id ?? ''} onChange={e => choose(e.target.value)}>
        {!door && <option value="">Choose a door</option>}
        {doors.map((d, i) => <option key={d.id} value={d.id}>{i + 1} · {place(d.id)} · {stateNames[d.state]}</option>)}
      </select></label>
    </fieldset>
    {!door ? <small>Click a door on the map or choose one here.</small> : <>
      <div role="status" aria-label="Door state"><strong>{stateNames[door.state]}</strong> {place(door.id)}</div>
      {use && view.current && <div className="door-use">
        <button className="gold" disabled={locked || !!use.problem} aria-describedby="door-cost"
          onClick={() => view.current && send({ kind: 'useDoor', combatantId: view.current, doorId: door.id, open: use.open })}>
          {name(view.current)} {use.open ? 'opens' : 'closes'} it
        </button>
        <small id="door-cost">{use.problem ?? (use.cost === 'free' ? 'Uses the free interaction. No movement spent.'
          : 'Free interaction already used. This costs the action.')}</small>
      </div>}
      {active ? <div className="door-use" role="group" aria-label="DM override">
        {rulings[door.state].map(([state, label]) => <button key={state} disabled={locked || (state !== 'open' && !!stuck)}
          onClick={() => send({ kind: 'setDoor', doorId: door.id, state })}>{label}</button>)}
        <small>{stuck ? name(stuck.id) + ' is standing in the doorway.' : 'DM changes cost nothing and ignore distance.'}</small>
      </div> : <small>Doors change only during active combat.</small>}
    </>}
  </section>
}

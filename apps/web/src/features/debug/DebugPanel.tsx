import type { CombatCommand, CombatOutcome, CombatView, MapCell } from '../../../../../shared/protocol'
import { doorsOf } from '../combat/doors'
import { landingOptions } from '../combat/destruction'
import { labels } from '../skirmish/roster'
import { inspectCommand, inspectFight } from './inspect'
import { DEBUG_SCOUT } from './sandbox'

const lookoutSquare: MapCell = { x: 9, y: 3, z: 2 }
const crateSquare: MapCell = { x: 2, y: 2, z: 0 }
const scoutStep: MapCell = { x: 5, y: 8, z: 0 }
/** Surfaces carry an asset id. Commands accept only the three coordinates. */
const cell = ({ x, y, z }: MapCell): MapCell => ({ x, y, z })

const standingProp = (view: CombatView, assetId: string) =>
  view.document.mapData.props.find(p => p.assetId === assetId)

const hpOf = (view: CombatView, objectId: string) =>
  view.terrain.objectHp.find(o => o.objectId === objectId)

function ObjectChecks({ view, locked, send, objectId, label, hp }: {
  view: CombatView
  locked: boolean
  send: (command: CombatCommand) => void
  objectId: string
  label: string
  hp: number
}) {
  const current = hpOf(view, objectId)
  const active = view.phase === 'active'
  return <span className="debug-door">
    <button disabled={locked || !active} onClick={() => send({ kind: 'setObjectHp', objectId, currentHp: hp, maximumHp: hp })}>
      Give {label} {hp} HP
    </button>
    <button disabled={locked || !active || !current} onClick={() => send({ kind: 'damageObject', objectId, amount: 5 })}>
      Damage {label} 5
    </button>
    <button disabled={locked || !active} onClick={() => {
      if (window.confirm('Break the ' + label + ' in this debug fight?')) send({ kind: 'breakObject', objectId })
    }}>Break {label}</button>
  </span>
}

export function DebugPanel({ view, last, locked, send }: {
  view: CombatView
  last: { command: CombatCommand; outcome?: CombatOutcome } | null
  locked: boolean
  send: (command: CombatCommand) => void
}) {
  const doors = doorsOf(view)
  const names = labels(view.combatants)
  const crate = standingProp(view, 'dungeon_crate')
  const table = standingProp(view, 'table_placeholder')
  const wall = view.document.mapData.edges.find(e => e.kind === 'wall' && e.state === 'intact')
  const balcony = view.document.mapData.surfaces.find(c => c.x === lookoutSquare.x && c.y === lookoutSquare.y && c.z === lookoutSquare.z)
  const crateFloor = view.document.mapData.surfaces.find(c => c.x === crateSquare.x && c.y === crateSquare.y && c.z === crateSquare.z)
  const scout = view.combatants.find(c => c.name === DEBUG_SCOUT)
  const current = view.combatants.find(c => c.id === view.current)
  const turn = view.order.find(t => t.combatantId === view.current)
  const active = view.phase === 'active'
  const link = table && view.terrain.breakTriggers?.find(t => t.objectId === table.id)
  return <section className="debug-panel" aria-label="Debug inspector">
    <h2>Debug inspector</h2>
    <p>These rows come from the confirmed fight. Quick checks send the same commands as the panels above.</p>
    <dl>{inspectFight(view).map(row => <div key={row.label}>
      <dt>{row.label}</dt><dd>{row.value}</dd>
    </div>)}</dl>

    <div className="debug-group" role="group" aria-label="Door checks">
      <h3>Doors</h3>
      {doors.map(door => <span key={door.id} className="debug-door">
        {view.current && <button disabled={locked || !active} onClick={() => send({
          kind: 'useDoor', combatantId: view.current!, doorId: door.id, open: door.state !== 'open',
        })}>{door.state === 'open' ? 'Current creature closes door' : 'Current creature opens door'}</button>}
        <button disabled={locked || !active || door.state === 'open'} onClick={() => send({ kind: 'setDoor', doorId: door.id, state: 'open' })}>Open door</button>
        <button disabled={locked || !active || door.state === 'closed'} onClick={() => send({ kind: 'setDoor', doorId: door.id, state: 'closed' })}>{door.state === 'locked' ? 'Unlock door' : 'Close door'}</button>
        <button disabled={locked || !active || door.state !== 'closed'} onClick={() => send({ kind: 'setDoor', doorId: door.id, state: 'locked' })}>Lock door</button>
        <ObjectChecks view={view} locked={locked} send={send} objectId={door.id} label="door" hp={20} />
      </span>)}
    </div>

    <div className="debug-group" role="group" aria-label="Object checks">
      <h3>Objects</h3>
      {crate && <ObjectChecks view={view} locked={locked} send={send} objectId={crate.id} label="crate" hp={20} />}
      {table && <ObjectChecks view={view} locked={locked} send={send} objectId={table.id} label="table" hp={20} />}
      {wall && <ObjectChecks view={view} locked={locked} send={send} objectId={wall.id} label="wall" hp={50} />}
    </div>

    <div className="debug-group" role="group" aria-label="Floor checks">
      <h3>Floors and falls</h3>
      <div className="walk-actions">
        {balcony && <button disabled={locked || !active} onClick={() => {
          if (window.confirm('Collapse Balcony (9, 3) in this debug fight?')) send({ kind: 'collapseFloor', cells: [cell(balcony)] })
        }}>Collapse lookout square</button>}
        {crateFloor && <button disabled={locked || !active} onClick={() => {
          if (window.confirm('Collapse Ground (2, 2) in this debug fight?')) send({ kind: 'collapseFloor', cells: [cell(crateFloor)] })
        }}>Collapse crate square</button>}
        {table && balcony && !link && <button disabled={locked || !active} onClick={() => send({
          kind: 'setBreakTrigger', objectId: table.id, cells: [lookoutSquare],
        })}>Link table to lookout square</button>}
        {table && link && <button disabled={locked || !active} onClick={() => send({
          kind: 'setBreakTrigger', objectId: table.id, cells: [],
        })}>Unlink table</button>}
        {view.terrain.unsupported.map(id => {
          const dest = landingOptions(view, id)[0]
          const name = names[view.combatants.findIndex(c => c.id === id)]
          return <button key={id} disabled={locked || !active || !dest} onClick={() => dest && send({
            kind: 'landCreature', combatantId: id, destination: cell(dest), damage: 0,
          })}>Land {name} with 0 damage</button>
        })}
      </div>
    </div>

    <div className="debug-group" role="group" aria-label="Turn and creature checks">
      <h3>Turns, movement and HP</h3>
      <div className="walk-actions">
        {active && view.current && <button disabled={locked} onClick={() => send({ kind: 'endTurn', combatantId: view.current! })}>End current turn</button>}
        {active && <button disabled={locked} onClick={() => send({ kind: 'pause' })}>Pause fight</button>}
        {view.phase === 'paused' && <button disabled={locked} onClick={() => send({ kind: 'resume' })}>Resume fight</button>}
        {scout && current?.id === scout.id && <button disabled={locked || !active} onClick={() => send({
          kind: 'walk', combatantId: scout.id, destination: scoutStep,
        })}>Walk scout to Ground (5, 8)</button>}
        {scout && current?.id === scout.id && scout.flightSpeedFeet > 0 && <button disabled={locked || !active} onClick={() => send({
          kind: 'fly', combatantId: scout.id, destination: scoutStep,
        })}>Fly scout to Ground (5, 8)</button>}
        {current && turn && <>
          <button disabled={locked || !active} onClick={() => send({ kind: 'damage', combatantId: current.id, amount: 5 })}>Damage current 5</button>
          <button disabled={locked || !active} onClick={() => send({ kind: 'heal', combatantId: current.id, amount: 5 })}>Heal current 5</button>
          <button disabled={locked || !active} onClick={() => send({ kind: 'setTemporaryHp', combatantId: current.id, amount: 5 })}>Give current 5 temp HP</button>
          <button disabled={locked || !active} onClick={() => send({
            kind: 'applyCondition',
            effect: { kind: 'prone', targetId: current.id, sourceId: null, concentrationId: null, duration: null, note: '' },
          })}>Make current prone</button>
          <button disabled={locked || !active} onClick={() => send({ kind: 'roll', diceCount: 1, dieSides: 20, bonus: 0 })}>Roll 1d20</button>
        </>}
      </div>
    </div>

    <details>
      <summary>Last confirmed command</summary>
      <pre>{last ? inspectCommand(last.command, last.outcome) : 'No command from this tab yet.'}</pre>
    </details>
    <details>
      <summary>Confirmed combat view</summary>
      <pre>{JSON.stringify({
        revision: view.revision, phase: view.phase, round: view.round, current: view.current,
        lockedDoors: view.lockedDoors, terrain: view.terrain, conditions: view.conditions,
        doors: doors.map(d => ({ id: d.id, state: d.state, at: d.edge.at, side: d.edge.side })),
        combatants: view.combatants.map(c => ({ id: c.id, name: c.name, position: c.position, remainingFeet: c.remainingFeet, remainingFlightFeet: c.remainingFlightFeet })),
      }, null, 2)}</pre>
    </details>
  </section>
}

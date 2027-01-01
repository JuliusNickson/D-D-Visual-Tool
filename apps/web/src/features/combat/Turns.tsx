import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { CombatCommand, CombatOutcome, CombatResource, CombatView, MapCell } from '../../../../../shared/protocol'
import { downLabels } from './api'
import { useTargeting } from './useTargeting'
import { TargetOverlay } from './TargetOverlay'
import { TargetList, TargetingPanel } from './TargetingPanel'
import { Conditions } from './ConditionControls'
import { labels as conditionNames, stopsMovement } from './conditions'
import { DoorOverlay } from './DoorOverlay'
import { DoorPanel } from './DoorPanel'
import { beside, doorsOf } from './doors'
import { standing, toggleSquare, type Preview } from './destruction'
import { TerrainOverlay } from './TerrainOverlay'
import { TerrainPanel } from './TerrainPanel'
import { objectNames } from './terrain'
import { Dice } from './Dice'
import { Health } from './Health'
import { Log } from './Log'
import { describe } from './history'
import { DebugPanel } from '../debug/DebugPanel'
import '../debug/debug.css'
import { FloorPicker } from '../maps/FloorPicker'
import { tileName } from '../maps/floors'
import { isTavern } from '../maps/tavern'
import { Emblem } from '../profiles/Sheet'
import { SkirmishBoard } from '../skirmish/SkirmishBoard'
import { covers, labels, side, spaceOf } from '../skirmish/roster'
import { levelsOf, useTileAim } from '../walks/useTileAim'

const resources: [CombatResource, string][] = [['action', 'Action'], ['bonusAction', 'Bonus action'], ['reaction', 'Reaction']]

export function Turns({ view, last, send, refresh, busy, offline, error, debug = false }: {
  view: CombatView
  /** The confirmed command that produced this revision, if it came from this tab. */
  last: { command: CombatCommand; outcome?: CombatOutcome } | null
  send: (action: CombatCommand) => void
  refresh: () => void
  busy: boolean
  offline: boolean
  error: string
  /** Opens terrain tools and shows the confirmed-state inspector. */
  debug?: boolean
}) {
  const { combatants, current, order, phase, round, revision, document } = view
  const names = useMemo(() => labels(combatants), [combatants])
  const pieces = useMemo(() => combatants.map(c => ({
    ...spaceOf(c), id: c.id, kind: c.kind,
    label: String(order.findIndex(t => t.combatantId === c.id) + 1),
  })), [combatants, order])
  // Keep a level selectable even if the last square beneath a creature fell.
  const levels = useMemo(() => [...new Set([...levelsOf(document.mapData), ...view.terrain.collapsed.map(c => c.z)])]
    .sort((a, b) => a - b), [document, view.terrain.collapsed])
  const tavern = useMemo(() => isTavern(document), [document])
  const tile = useTileAim(document.mapData, levels)
  // Keep the inspected target through HP edits, then follow the next turn.
  const turnKey = [phase, round, current].join(':')
  const [inspect, setInspect] = useState<{ id: string; turnKey: string } | null>(null)
  const [choice, setChoice] = useState<{ at: MapCell; revision: number } | null>(null)
  const [flier, setFlier] = useState<string | null>(null)
  const selected = inspect?.turnKey === turnKey ? inspect.id : current ?? order[0].combatantId
  const index = combatants.findIndex(c => c.id === selected)
  const creature = combatants[index]
  const turn = order.find(t => t.combatantId === selected)
  const activeName = names[pieces.findIndex(p => p.id === current)]
  const locked = busy || offline
  const doors = useMemo(() => doorsOf(view), [view])
  const [doorChoice, setDoorChoice] = useState<{ id: string; turnKey: string } | null>(null)
  const actor = combatants.find(c => c.id === current)
  // Offer the door beside the current creature until the DM picks another one this turn.
  const door = doors.find(d => doorChoice?.turnKey === turnKey ? d.id === doorChoice.id : actor && beside(spaceOf(actor), d))
  const aim = useTargeting(view, selected, locked)
  const details = useRef<HTMLHeadingElement>(null)
  const targeting = !!aim.tool
  const acting = phase === 'active' && current === selected
  const immobilized = view.conditions.some(c => c.effect.targetId === selected && stopsMovement(c.effect.kind))
  const [terrainOpen, setTerrainOpen] = useState(debug)
  const [fixtureId, setFixtureId] = useState('')
  const items = useMemo(() => standing(view), [view])
  const fixture = items.find(i => i.id === (fixtureId || door?.id)) ?? items[0]
  const linked = view.terrain.breakTriggers?.find(t => t.objectId === fixture?.id)
  const [draft, setDraft] = useState<Preview | null>(null)
  // A preview belongs to one revision. A stale-tab refresh must never reapply it.
  const preview = draft?.revision === revision && !targeting ? draft : null
  const unsupported = view.terrain.unsupported.includes(selected)
  const moving = acting && !targeting && !immobilized && !unsupported && !preview
  const canAdjust = phase === 'active' && (!targeting || !!aim.recipient)
  const destination = moving && choice?.revision === revision ? choice.at : null
  const status = useRef<HTMLDivElement>(null)
  const previousBusy = useRef(false)
  useEffect(() => {
    // A pending command disables its trigger. Restore a keyboard starting point
    // only if the user hasn't moved focus elsewhere in the meantime.
    if (previousBusy.current && !busy && window.document.activeElement === window.document.body)
      status.current?.focus({ preventScroll: true })
    previousBusy.current = busy
  }, [busy])
  const heading = useRef<HTMLHeadingElement>(null)
  const ribbon = useRef<HTMLOListElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    const list = ribbon.current
    const item = list?.querySelector<HTMLElement>('[aria-pressed=true]')
    if (item && list) list.scrollLeft = item.offsetLeft - (list.clientWidth - item.offsetWidth) / 2
  }, [selected])

  function select(id: string) {
    setInspect({ id, turnKey })
    setChoice(null)
    setFlier(null)
    const piece = pieces.find(p => p.id === id)
    if (piece && tile.level !== null) tile.changeLevel(piece.at.z)
  }
  function chooseDoor(id: string) {
    setDoorChoice({ id, turnKey })
    setFixtureId(id)
    const found = doors.find(d => d.id === id)
    if (found && tile.level !== null) tile.changeLevel(found.edge.at.z)
  }
  function pick(at: MapCell | null, doorId?: string) {
    if (locked) return
    if (targeting) return aim.pick(at)
    if (preview) {
      if (at) setDraft({ ...toggleSquare(view, preview.cells, at), support: preview.support })
      return
    }
    if (doorId) return chooseDoor(doorId)
    const piece = at && pieces.find(p => covers(p, at))
    if (piece && (piece.id !== current || !acting)) select(piece.id)
    else setChoice(moving && at ? { at, revision } : null)
  }

  function toggleTargeting() {
    setChoice(null)
    setDraft(null)
    aim.toggle()
  }
  const move = creature.flightSpeedFeet && flier === selected ? 'fly' : 'walk'
  const position = (at: MapCell) => tileName(at, tavern)
  const objects = objectNames(view, position)
  const say = {
    creature: (id: string) => names[combatants.findIndex(c => c.id === id)], place: position,
    object: (id: string) => objects.get(id) ?? 'an unknown object',
  }
  const down = order.find(t => t.combatantId === current)?.currentHp === 0
  const phaseLabel = { draft: 'Draft', active: 'Active', paused: 'Paused', completed: 'Completed' }[phase]
  return <div className="map-preview skirmish combat">
    <header>
      <div>
        <div className="eyebrow">{debug ? 'DEBUG FIGHT' : 'SAVED COMBAT'} · REVISION {revision}</div>
        <h1 ref={heading} tabIndex={-1}>{document.name}</h1>
      </div>
      <div className="walk-actions">
        <button disabled={locked && !targeting} aria-pressed={targeting} onClick={toggleTargeting}>
          {targeting ? 'Close targeting' : 'Ruler & areas'}
        </button>
        {busy && <small role="status">Updating…</small>}
        <button disabled={busy} onClick={refresh}>{offline ? 'Reconnect' : 'Refresh combat'}</button>
        {!busy && <Link to={debug ? '/battlefield/debug' : '/battlefield/combat'}>{debug ? 'New debug fight' : 'New combat'}</Link>}
      </div>
    </header>
    <div className="combat-bar">
      <div ref={status} tabIndex={-1} role="status" aria-label="Turn">
        <strong>{round ? 'Round ' + round : 'Initiative'}</strong>
        <span>{phaseLabel}{activeName && ' · ' + activeName}</span>
      </div>
      <div className="walk-actions">
        {phase === 'draft' && <button disabled={locked} className="gold" onClick={() => send({ kind: 'start' })}>Start combat</button>}
        {phase === 'active' && current && <>
          <button className="gold" disabled={locked} onClick={() => send({ kind: 'endTurn', combatantId: current })}>{down ? 'Skip turn' : 'End turn'}</button>
          <button disabled={locked} onClick={() => send({ kind: 'pause' })}>Pause</button>
        </>}
        {phase === 'paused' && <button disabled={locked} className="gold" onClick={() => send({ kind: 'resume' })}>Resume</button>}
        {(phase === 'paused' || phase === 'active') && <button disabled={locked} onClick={() => {
          if (window.confirm('End this combat permanently? You can still view the final positions.')) send({ kind: 'endCombat' })
        }}>End combat</button>}
      </div>
    </div>
    <ol ref={ribbon} className="initiative" aria-label="Initiative order">
      {order.map((t, i) => {
        const n = pieces.findIndex(p => p.id === t.combatantId)
        const active = t.combatantId === current
        return <li key={t.combatantId}>
          <button disabled={busy} aria-current={active ? 'step' : undefined} aria-pressed={selected === t.combatantId}
            onClick={() => select(t.combatantId)}>
            <span className="initiative-rank">{i + 1}</span>
            <Emblem emblem={combatants[n].emblem} />
            <span><b>{names[n]}</b><small>{active ? 'Current · ' : ''}Initiative {t.initiative}</small>
              <small className={t.currentHp === 0 ? 'down' : ''}>{t.currentHp} / {t.maximumHp} HP{t.temporaryHp > 0 && ' · +' + t.temporaryHp + ' temp'}{t.downStatus && ' · ' + downLabels[t.downStatus]}</small>
              {view.terrain.unsupported.includes(t.combatantId) && <small>Needs landing</small>}
              {view.conditions.filter(c => c.effect.targetId === t.combatantId).map(({ id, effect }) =>
                <small key={id} className="condition-badge">{conditionNames[effect.kind]}{effect.duration && ' · ' + effect.duration.remaining}</small>)}
            </span>
          </button>
        </li>
      })}
    </ol>
    {error && <p role="alert">{error}</p>}
    <div className="walk-layout">
      <div className="combat-field">
        <TargetingPanel aim={aim} view={view} names={names} position={position} cursor={tile.aim} locked={locked}
          refresh={refresh} />
        <TerrainPanel view={view} names={say} send={send} locked={locked || phase !== 'active'} items={items}
          open={terrainOpen} selected={fixture} targeting={targeting} preview={preview}
          choose={id => {
            const item = items.find(i => i.id === id)
            setFixtureId(id)
            if (item && tile.level !== null) tile.changeLevel(item.at.z)
          }}
          toggle={() => { setTerrainOpen(!terrainOpen); setDraft(null) }}
          begin={support => {
            setChoice(null)
            setDraft({ revision, support, cells: support ? linked?.cells ?? [] : [] })
          }}
          pick={pick} cancel={() => setDraft(null)} />
        {levels.length > 1 && <FloorPicker levels={levels} level={tile.level} tavern={tavern}
          onChange={z => { setChoice(null); tile.changeLevel(z) }} />}
        <SkirmishBoard document={document} problems={new Set(view.terrain.unsupported)} level={tile.level} pieces={pieces} selected={selected} notice={phaseLabel}
          aim={tile.aim && (moving || targeting || preview) ? { at: tile.aim, sizeCells: targeting || preview ? 1 : creature.sizeCells, blocked: false } : null}
          chosen={destination && { at: destination, sizeCells: creature.sizeCells, blocked: false }}
          tool={{
            overlay: <>
              <DoorOverlay doors={doors} chosen={door?.id} level={tile.level} pickable={!targeting && !preview} />
              <TerrainOverlay view={view} level={tile.level} preview={preview?.cells ?? (terrainOpen && !targeting ? linked?.cells : undefined)}
                item={terrainOpen && !preview && !targeting ? fixture : undefined} />
              {targeting && <TargetOverlay aim={aim} roster={combatants} level={tile.level} />}
            </>,
            label: preview ? 'Combat map. Arrows aim, brackets change floor, Enter toggles a collapse square, Escape cancels.' : targeting ? 'Combat map. Arrows aim, brackets change floor, Enter targets, F and Shift+F rotate the template, Escape closes targeting.' : 'Combat map. Arrows aim, brackets change floor, Enter selects a creature or destination. Escape clears the destination.',
            hint: preview ? 'Arrows aim · Enter toggles a square · Esc cancels collapse' : targeting ? 'Arrows aim · [ ] floor · Enter targets · Esc closes' : 'Arrows aim · [ ] floor · Enter selects · Esc clears',
            onHover: tile.onHover, onPick: (cell, doorId) => { tile.byPointer(); pick(cell, doorId) },
            onKey: e => {
              if (e.ctrlKey || e.metaKey || e.altKey) return false
              if (targeting && aim.directional && e.key.toLowerCase() === 'f') {
                aim.rotate(e.shiftKey ? 1 : -1)
                return true
              }
              if (tile.steer(e, aim.actor?.position ?? creature.position)) {
                if (e.key === '[' || e.key === ']') setChoice(null)
                return true
              }
              if (e.key === 'Enter') { if (!e.repeat) pick(tile.aim ?? (preview ? { ...creature.position, z: tile.level ?? creature.position.z } : null)); return true }
              if (e.key === 'Escape') {
                if (preview) setDraft(null)
                else if (targeting) toggleTargeting()
                else setChoice(null)
                return true
              }
              return false
            },
          }} />
        <DoorPanel view={view} doors={doors} door={door} choose={chooseDoor} place={id => say.object(id).replace('the door at ', '')} name={say.creature}
          locked={locked} send={send} />
        <TargetList aim={aim} view={view} names={names} inspect={id => {
          aim.inspect(id)
          select(id)
          requestAnimationFrame(() => details.current?.focus())
        }} />
      </div>
      {turn && <section className="walk-panel combat-details" aria-label="Combatant details">
        <div className="eyebrow">{side(creature.kind).toUpperCase()} · {current === selected ? 'CURRENT TURN' : 'INSPECTING'}</div>
        <h2 ref={details} tabIndex={-1}>{names[index]}</h2>
        <small>{position(creature.position)}</small>
        {targeting && !aim.recipient && <small>Choose a checked target in the list to review its HP.</small>}
        <Health key={selected + ':' + revision} turn={turn} name={names[index]} active={canAdjust} locked={locked} send={send} />
        {canAdjust && <Dice turn={turn} name={names[index]} revision={revision} locked={locked} send={send}
          result={last?.command.kind === 'roll' ? describe(last.command, last.outcome, say) : ''} />}
        <Conditions key={'effects:' + selected + ':' + revision} view={view} target={selected} name={say.creature} locked={locked} send={send} />
        <div className="combat-resources" aria-live="polite">
          {resources.map(([resource, label]) => <button key={resource}
            disabled={locked || !turn[resource] || phase !== 'active' || (!acting && resource !== 'reaction')}
            aria-label={label + (turn[resource] ? ' available' : ' spent')}
            onClick={() => send({ kind: 'spend', combatantId: selected, resource })}>
            {label}<span>{turn[resource] ? 'Available' : 'Spent'}</span>
          </button>)}
        </div>
        <small>{phase === 'active' ? acting ? 'Select a resource to spend it.' : 'Only reactions can be spent out of turn.' : 'Resources are read-only.'}</small>
        <div className="combat-balance" aria-live="polite">
          <span>Walk <b>{creature.remainingFeet} / {creature.speedFeet} ft</b></span>
          <span>Flight <b>{creature.remainingFlightFeet} / {creature.flightSpeedFeet} ft</b></span>
          <span>Free interaction <b>{turn.interaction ? 'Available' : 'Used'}</b></span>
        </div>
        {unsupported && <small>Resolve this creature’s fall before moving it.</small>}
        {moving && <>
          {creature.flightSpeedFeet > 0 && <div className="travel-modes">
            <button aria-pressed={move === 'walk'} onClick={() => setFlier(null)}>Walk</button>
            <button aria-pressed={move === 'fly'} onClick={() => setFlier(selected)}>Fly</button>
          </div>}
          <p role="status" aria-label="Destination">{destination ? 'To ' + position(destination)
            : tile.aim ? 'Aim · ' + position(tile.aim) : 'Choose a destination on the map.'}</p>
          <div className="walk-actions">
            <button disabled={locked || !destination} onClick={() => destination && send({ kind: move, combatantId: selected, destination })}>
              {move === 'walk' ? 'Confirm walk' : 'Confirm flight'}
            </button>
            {destination && <button disabled={locked} onClick={() => setChoice(null)}>Cancel</button>}
          </div>
        </>}
        {current && !acting && current !== selected && <button onClick={() => select(current)}>Back to {activeName}</button>}
      </section>}
    </div>
    <Log view={view} names={say} />
    {debug && <DebugPanel view={view} last={last} locked={locked} send={send} />}
  </div>
}

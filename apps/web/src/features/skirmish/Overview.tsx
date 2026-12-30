import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { MapCell, MoveRange, OverrideChange, WalkPoint } from '../../../../../shared/protocol'
import { FloorPicker } from '../maps/FloorPicker'
import { tileName } from '../maps/floors'
import { coord } from '../maps/geometry'
import { isTavern } from '../maps/tavern'
import { Emblem } from '../profiles/Sheet'
import { levelsOf, useTileAim } from '../walks/useTileAim'
import { RouteOverlay } from '../walks/WalkOverlay'
import { ModePicker, PushFields, TeleportFields, type Heading, type Mode } from './MoveControls'
import { OverridePanel } from './OverridePanel'
import { SkirmishBoard, type Piece } from './SkirmishBoard'
import { canPass, covers, feetIn, feetLeft, labels, openFloor, overlap, side, spaceOf, type Effect, type SkirmishApi } from './roster'
import { useMoves, type Confirmed } from './useMoves'

const still: readonly MapCell[] = []
const noTiles: readonly WalkPoint[] = []
const same = (a: MapCell | null | undefined, b: MapCell | null | undefined) => !!a && !!b && coord(a) === coord(b)

type Choice = { cell: MapCell; mover: string; revision: number }
type Aimed = { heading: Heading; mover: string; revision: number }

export function Overview({ api, confirmed, started, busy, error, refresh, prepare, onConfirm, onEnd }: {
  api: SkirmishApi
  confirmed: Confirmed
  started: boolean
  busy: boolean
  error?: string
  refresh: (id: string) => void
  prepare: () => void
  onConfirm: (next: Confirmed) => void
  onEnd: (id: string) => void
}) {
  const { view, routes } = confirmed
  const { document, combatants, revision } = view
  const levels = useMemo(() => levelsOf(document.mapData), [document])
  const tavern = useMemo(() => isTavern(document), [document])
  const open = useMemo(() => openFloor(document), [document])
  const pieces = useMemo(() => {
    const names = labels(combatants)
    return combatants.map((c, i): Piece => ({ ...spaceOf(c), id: c.id, label: names[i], kind: c.kind, route: routes[c.id] ?? still }))
  }, [combatants, routes])
  const place = (cell: MapCell) => tileName(cell, tavern)
  const nameOf = (id: string) => pieces.find(p => p.id === id)?.label ?? 'Creature'

  const tile = useTileAim(document.mapData, levels)
  const { aim, level } = tile
  const [selected, setSelected] = useState<string | null>(null)
  const [choice, setChoice] = useState<Choice | null>(null)
  const [overriding, setOverriding] = useState<OverrideChange['kind'] | null>(null)
  const [mode, setMode] = useState<Mode>('walk')
  const [rangeText, setRangeText] = useState('')
  const [distanceText, setDistanceText] = useState('')
  const [aimed, setAimed] = useState<Aimed | null>(null)
  const mover = combatants.find(c => c.id === selected)
  // A choice belongs to one creature and revision. Any confirmed change drops it.
  const chosen = choice && choice.mover === selected && choice.revision === revision ? choice.cell : null
  const heading = aimed && aimed.mover === selected && aimed.revision === revision ? aimed.heading : null
  const rangeFeet = feetIn(rangeText, 1)
  const distanceFeet = feetIn(distanceText, 5)
  const size = mover?.sizeCells ?? 1
  // An override can only use a free tile, so a refused choice gives way to the next one.
  const target = overriding && mover && chosen && aim && inTheWay(mover.id, chosen) ? aim : chosen ?? aim

  const travel = overriding || mode === 'walk' ? 'walk' : mode === 'fly' ? 'fly' : null
  const effect: Effect | null = overriding || !mover ? null
    // Rust still decides. A tile without room is explained here instead of being asked about.
    : mode === 'teleport' ? chosen && rangeFeet && !inTheWay(mover.id, chosen) ? { kind: mode, intent: { destination: chosen, rangeFeet } } : null
      : mode === 'push' && heading && distanceFeet ? { kind: mode, intent: { ...heading, distanceFeet } } : null
  const moves = useMoves({ api, confirmed, mover, travel, target: overriding || !travel ? null : target, effect,
    refreshing: busy, refreshFailed: !!error, refresh, onConfirm, onEnd,
    describe: c => nameOf(c.id) + ' is at ' + place(c.position) + ' with ' + c.remainingFeet + ' ft '
      + (c.flightSpeedFeet ? 'walking and ' + c.remainingFlightFeet + ' ft flight ' : '') + 'left.' })
  const { cost, result } = moves
  const stop = result?.path.at(-1)

  const title = useRef<HTMLHeadingElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const reason = useRef<HTMLInputElement>(null)
  // The start button is gone, so move focus to the new screen.
  useEffect(() => { if (started) title.current?.focus() }, [started])

  const under = (cell: MapCell) => pieces.find(p => covers(p, cell))
  const there = aim ? under(aim) : undefined
  const here = same(target, mover?.position)
  const obstacle = mover && target && !here ? inTheWay(mover.id, target, overriding ? undefined : moves.range) : null
  const blocked = overriding || !travel ? !!obstacle || moves.refused : !!moves.range && !here && cost === undefined

  // Open air would bury the board in outlines, so only allied squares get one.
  const { range } = moves
  const allied = useMemo(() => range?.passing.filter(({ cell }) =>
    pieces.some(p => p.id !== selected && overlap(p, { at: cell, sizeCells: size }))) ?? noTiles, [range, pieces, selected, size])

  function met(id: string, at: MapCell) {
    return pieces.filter(p => p.id !== id && overlap(p, { at, sizeCells: size }))
  }
  /** Why the creature cannot stand there, whatever its movement. The range tells which tiles it can still cross. */
  function inTheWay(id: string, at: MapCell, range?: MoveRange) {
    const space = { at, sizeCells: size }
    const others = met(id, at).map(p => p.label).join(' and ')
    const passes = !!range && canPass(range, at)
    if (others && passes)
      return nameOf(id) + ' can pass through ' + others + ' at ' + place(at) + ' but cannot stop there.'
    if (others) return others + (size > 1 ? ' is in the way at ' : ' is at ') + place(at) + '.'
    if (open(space)) return null
    if (passes) return nameOf(id) + ' can fly through ' + place(at) + ' but needs clear floor to land.'
    return size > 1 ? nameOf(id) + ' needs clear floor under its whole space at ' + place(at) + '.'
      : place(at) + ' has no clear floor to stand on.'
  }

  function waypoint(cell: MapCell) {
    if (!mover || !moves.range || !canPass(moves.range, cell)) return place(cell)
    return met(mover.id, cell).length ? place(cell) + ' · passing through' : 'In the air (' + cell.x + ', ' + cell.y + ') at ' + cell.z * 5 + ' ft'
  }

  function clear() {
    setChoice(null)
    setAimed(null)
  }
  function change(next: Mode) {
    if (moves.moving) return
    moves.clearNote()
    clear()
    setMode(next)
  }
  function select(id: string | null) {
    if (moves.moving) return
    moves.clearNote()
    clear()
    setOverriding(null)
    setSelected(id)
    if (mode === 'fly' && !combatants.find(c => c.id === id)?.flightSpeedFeet) setMode('walk')
  }
  function override(kind: OverrideChange['kind'] | null) {
    if (moves.moving) return
    moves.clearNote()
    clear()
    setOverriding(kind)
  }
  function pick(cell: MapCell | null) {
    if (moves.moving) return
    const found = cell && under(cell)
    if (found && found.id !== selected && !overriding) select(found.id)
    // Neither uses a tile. A push has its own direction control.
    else if ((overriding ? overriding === 'movement' : mode === 'push') && cell) return
    else if (mover && cell && !same(cell, mover.position)) {
      moves.clearNote()
      setChoice({ cell, mover: mover.id, revision })
    } else if (chosen || heading) clear()
    else if (!cell && overriding) override(null)
    else if (!cell) select(null)
  }
  function onKey(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return false
    if (tile.steer(event, (mover ?? combatants[0]).position)) return true
    if (event.key === 'Escape') {
      pick(null)
      return true
    }
    if (event.key === 'Enter') {
      if (event.repeat) return true
      if (chosen && (!aim || same(aim, chosen))) {
        if (overriding) reason.current?.focus()
        else moves.confirm()
      }
      else if (aim) pick(aim)
      return true
    }
    return false
  }

  /** What a teleport or push would do. Distances come from the server. */
  function displacement(name: string) {
    if (mode === 'push') return result && stop
      ? name + ' is pushed ' + result.distanceFeet + ' ft to ' + place(stop) + '.'
        + (result.stoppedEarly ? ' It stops early, because the way is blocked before ' + distanceFeet + ' ft.' : '') + ' No movement is spent.'
      : moves.refused ? name + ' stays where it is.' : effect && !moves.error ? 'Checking the push…'
        : 'Choose the direction and distance ' + name + ' is pushed.'
    if (!target) return 'Choose where ' + name + ' appears. Walls and creatures on the way do not matter.'
    if (here) return name + ' is here, at ' + place(target) + '.'
    if (obstacle) return obstacle
    if (result) return name + ' appears at ' + place(target) + ', ' + result.distanceFeet + ' ft away. No movement is spent.'
    if (!rangeFeet) return 'Enter the teleport range, then choose where ' + name + ' appears.'
    return effect && !moves.error ? 'Checking the teleport…' : 'Teleport ' + name + ' to ' + place(target) + '.'
  }
  /** The button says what is still missing. */
  function action() {
    if (moves.moving) return 'Moving…'
    if (mode === 'push') return result ? 'Confirm push · ' + result.distanceFeet + ' ft' : !heading ? 'Choose a direction'
      : !distanceFeet ? 'Enter a distance in steps of 5 ft' : moves.refused ? 'Choose another direction' : moves.error ? 'Refresh to try again' : 'Checking…'
    if (mode === 'teleport') return result ? 'Confirm teleport · ' + result.distanceFeet + ' ft' : !rangeFeet ? 'Enter a range in feet'
      : !chosen ? 'Choose where to teleport' : obstacle || moves.refused ? 'Choose another tile' : moves.error ? 'Refresh to try again' : 'Checking…'
    if (chosen && cost !== undefined) return (mode === 'fly' ? 'Confirm flight · ' : 'Confirm move · ') + cost + ' ft'
    return mode === 'fly' ? 'Choose a tile to land on' : 'Choose a tile to move'
  }

  function ruler() {
    if (!mover) return aim ? place(aim) + (there ? ' · ' + there.label + '. Choose it to move it.' : '')
      : 'Choose a creature on the map or in the list.'
    const name = nameOf(mover.id)
    if (overriding === 'movement') return 'Set how far ' + name + ' can still move.'
    if (overriding) return !target ? 'Choose any free tile. Distance, walls and enemies on the way do not matter.'
      : here ? name + ' is here, at ' + place(target) + '.' : obstacle ?? 'Put ' + name + ' at ' + place(target) + '. No movement is spent.'
    if (!travel) return displacement(name)
    const left = feetLeft(mover, travel)
    const flying = travel === 'fly'
    if (moves.loading) return 'Checking where ' + name + ' can go…'
    if (!target) return left ? 'Point at a tile, or focus the map and use the arrow keys.' : name + ' has no ' + (flying ? 'flight' : 'movement') + ' left.'
    if (here) return name + ' is here, at ' + place(target) + '.'
    if (cost !== undefined) return place(target) + ' costs ' + cost + ' ft' + (flying ? ' of flight. ' : '. ') + (left - cost) + ' ft left after ' + (flying ? 'landing.' : 'moving.')
    if (!moves.range) return place(target)
    return obstacle ?? place(target) + ' cannot be reached with ' + left + ' ft ' + (flying ? 'of flight ' : '') + 'left.'
  }

  // Pointing at someone else shows their space. Otherwise show where the chosen creature would stand.
  const other = !!there && there.id !== selected && !overriding
  const pushing = mode === 'push' && !overriding
  const pointed = other ? there : aim && !pushing ? { at: aim, sizeCells: size } : null
  const able = moves.ready && (pushing ? !!heading : !!chosen)
  // A push shows its line. A teleport crosses nothing, so it marks only where it ends.
  const drawn = travel ? moves.path : result && stop && (pushing
    ? result.path.map((cell, i) => ({ cell, costFeet: i * 5 })) : [{ cell: stop, costFeet: result.distanceFeet }])
  return <div className="map-preview skirmish">
    <header>
      <div>
        <div className="eyebrow">SKIRMISH · MAP REVISION {view.sourceRevision}</div>
        <h1 ref={title} tabIndex={-1}>{document.name}</h1>
      </div>
      {levels.length > 1 && <FloorPicker levels={levels} level={level} tavern={tavern} onChange={tile.changeLevel} />}
    </header>
    <div className="walk-layout">
      <SkirmishBoard document={document} level={level} pieces={pieces} selected={selected}
        aim={pointed && !same(pointed.at, chosen) ? { ...pointed, blocked: blocked && !chosen && !other } : null}
        chosen={pushing ? stop && { at: stop, sizeCells: size, blocked: false } : chosen && { at: chosen, sizeCells: size,
          blocked: overriding && mover ? !!inTheWay(mover.id, chosen) : blocked }}
        notice="Local skirmish" tool={{
          label: 'Skirmish map. Arrows move the cursor along the grid, brackets change floor, Enter selects a creature or chooses its destination, and Enter again confirms the move. Escape cancels.',
          hint: 'Arrows aim · [ ] floor · Enter selects, chooses, then confirms · Esc cancels',
          overlay: !overriding && (moves.range || drawn) && <RouteOverlay level={level} reachable={moves.range?.reachable ?? noTiles} passing={allied}
            path={drawn} size={size} />,
          onHover: tile.onHover,
          onPick: cell => { tile.byPointer(); pick(cell) },
          onKey,
        }} />
      <div className="skirmish-side">
        <section className="walk-panel" aria-label="Movement">
          <div className="skirmish-budgets">
            <div>{mover && <small>Walking</small>}
              <p className="walk-budget" role="status" aria-label="Remaining movement">
                {mover ? <><strong>{mover.remainingFeet} ft</strong> left for {nameOf(mover.id)}</> : 'No creature selected'}</p></div>
            {mover && <div><small>Flight</small>
              <p className="walk-budget" role="status" aria-label="Remaining flight">
                {mover.flightSpeedFeet ? <><strong>{mover.remainingFlightFeet} ft</strong> left</> : 'Cannot fly'}</p></div>}
          </div>
          {mover && !overriding && <ModePicker mode={mode} canFly={!!mover.flightSpeedFeet} onMode={change} />}
          {mover && !overriding && mode === 'teleport' && <TeleportFields range={rangeText} onRange={setRangeText} />}
          {mover && pushing && <PushFields heading={heading} distance={distanceText} onDistance={setDistanceText}
            onHeading={next => {
              if (moves.moving) return
              moves.clearNote()
              setAimed({ heading: next, mover: mover.id, revision })
            }} />}
          <p className="walk-ruler" role="status" aria-label="Path ruler">{ruler()}</p>
          {moves.path && <ol className="walk-path" aria-label="Route">
            {moves.path.map(p => <li key={coord(p.cell)}>
              <span>{waypoint(p.cell)}</span><span>{p.costFeet} ft</span>
            </li>)}
          </ol>}
          {moves.error && <p role="alert">{moves.error.message}</p>}
          {overriding && mover ? <OverridePanel key={mover.id} name={nameOf(mover.id)} remaining={mover.remainingFeet} reasonRef={reason}
            kind={overriding} onKind={override}
            place={chosen && { at: chosen, text: place(chosen), blocked: same(chosen, mover.position) || !!inTheWay(mover.id, chosen) }} ready={moves.settled} sending={moves.moving}
            onSubmit={(change, why) => moves.override(change, why, () => {
              setOverriding(null)
              // The form is gone, so return to the button that opened it.
              toggle.current?.focus()
            })} /> : <div className="walk-actions">
            <button className="gold" aria-disabled={!able} onClick={() => { if (able) moves.confirm() }}>{action()}</button>
            <button aria-disabled={!(chosen || heading) || moves.busy} onClick={() => { if (!moves.busy) clear() }}>Cancel</button>
          </div>}
          {mover && <button ref={toggle} aria-expanded={!!overriding} aria-disabled={moves.moving} onClick={() => override(overriding ? null : 'place')}>
            {overriding ? 'Back to normal movement' : 'DM override'}</button>}
          {/* The buttons and this region stay mounted, so focus survives a move and the result is announced. */}
          <p role="status" aria-label="Last move">{moves.note?.tone === 'status' && moves.note.text}</p>
          {moves.note?.tone === 'alert' && <p role="alert">{moves.note.text}</p>}
          {error && <p role="alert">Cannot check the latest positions. {error}</p>}
          {!overriding && !!allied.length && <small>Outlined tiles can be passed through. A move cannot end there.</small>}
          {!overriding && mode === 'fly' && <small>Flight can cross gaps and open air, but must end on free floor.</small>}
          {size > 1 && !pushing && <small>Large creature: point where its top corner should go, as seen before turning the camera. The outline shows its whole space.</small>}
        </section>
        <section className="walk-panel" aria-label="Creatures">
          <h2>Creatures · {combatants.length}</h2>
          <ul className="skirmish-list">{combatants.map((c, i) => <li key={c.id}>
            <button aria-pressed={selected === c.id} disabled={moves.moving} onClick={() => select(selected === c.id ? null : c.id)}>
              <Emblem emblem={c.emblem} />
              <span>{pieces[i].label}<small>{side(c.kind)} · {c.sizeCells} × {c.sizeCells}</small>
                <small>{place(c.position)}</small><small>{c.remainingFeet} of {c.speedFeet} ft left</small>
                {c.flightSpeedFeet > 0 && <small>Flight {c.remainingFlightFeet} of {c.flightSpeedFeet} ft left</small>}</span>
            </button>
          </li>)}</ul>
          <div className="walk-actions">
            <button disabled={moves.busy} onClick={moves.refresh}>{busy ? 'Refreshing…' : 'Refresh'}</button>
            <button disabled={moves.busy} onClick={prepare}>Set up another</button>
          </div>
          <small>Movement and flight do not refill yet. A DM override can set walking. Another start or an API restart ends the skirmish.</small>
        </section>
        {!!view.overrides.length && <section className="walk-panel" aria-label="Override log">
          <h2>DM overrides · {view.overrides.length}</h2>
          <ol className="skirmish-log">{view.overrides.map(({ revision, combatantId, change, reason }) => <li key={revision}>
            <strong>{nameOf(combatantId)}</strong>
            <span>{change.kind === 'place' ? place(change.from) + ' → ' + place(change.to)
              : 'Movement left ' + change.fromFeet + ' → ' + change.toFeet + ' ft'}</span>
            <q>{reason}</q>
          </li>).reverse()}</ol>
          <small>Newest first. The log ends with this skirmish.</small>
        </section>}
      </div>
    </div>
  </div>
}

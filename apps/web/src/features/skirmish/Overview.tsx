import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { MapCell, OverrideChange } from '../../../../../shared/protocol'
import { FloorPicker } from '../maps/FloorPicker'
import { tileName } from '../maps/floors'
import { coord } from '../maps/geometry'
import { isTavern } from '../maps/tavern'
import { Emblem } from '../profiles/Sheet'
import { levelsOf, useTileAim } from '../walks/useTileAim'
import { RouteOverlay } from '../walks/WalkOverlay'
import { OverridePanel } from './OverridePanel'
import { SkirmishBoard, type Piece } from './SkirmishBoard'
import { canPass, covers, labels, openFloor, overlap, side, spaceOf, type SkirmishApi } from './roster'
import { useMoves, type Confirmed } from './useMoves'

const still: readonly MapCell[] = []
const same = (a: MapCell | null | undefined, b: MapCell | null | undefined) => !!a && !!b && coord(a) === coord(b)

type Choice = { cell: MapCell; mover: string; revision: number }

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
  const mover = combatants.find(c => c.id === selected)
  // A choice belongs to one creature and revision. Any confirmed change drops it.
  const chosen = choice && choice.mover === selected && choice.revision === revision ? choice.cell : null
  const size = mover?.sizeCells ?? 1
  // An override can only use a free tile, so a refused choice gives way to the next one.
  const target = overriding && mover && chosen && aim && inTheWay(mover.id, chosen) ? aim : chosen ?? aim

  const moves = useMoves({ api, confirmed, mover, target: overriding ? null : target, refreshing: busy, refreshFailed: !!error, refresh, onConfirm, onEnd,
    describe: c => nameOf(c.id) + ' is at ' + place(c.position) + ' with ' + c.remainingFeet + ' ft left.' })
  const { cost } = moves

  const heading = useRef<HTMLHeadingElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const reason = useRef<HTMLInputElement>(null)
  // The start button is gone, so move focus to the new screen.
  useEffect(() => { if (started) heading.current?.focus() }, [started])

  const under = (cell: MapCell) => pieces.find(p => covers(p, cell))
  const there = aim ? under(aim) : undefined
  const here = same(target, mover?.position)
  const obstacle = mover && target && !here ? inTheWay(mover.id, target) : null
  const blocked = overriding ? !!obstacle : !!moves.range && !here && cost === undefined

  /** Why the creature cannot stand there, whatever its movement. */
  function inTheWay(id: string, at: MapCell) {
    const space = { at, sizeCells: size }
    const met = pieces.filter(p => p.id !== id && overlap(p, space)).map(p => p.label).join(' and ')
    if (!overriding && met && moves.range && canPass(moves.range, at))
      return nameOf(id) + ' can pass through ' + met + ' at ' + place(at) + ' but cannot stop there.'
    if (met) return met + (size > 1 ? ' is in the way at ' : ' is at ') + place(at) + '.'
    if (open(space)) return null
    return size > 1 ? nameOf(id) + ' needs clear floor under its whole space at ' + place(at) + '.'
      : place(at) + ' has no clear floor to stand on.'
  }

  function select(id: string | null) {
    if (moves.moving) return
    moves.clearNote()
    setChoice(null)
    setOverriding(null)
    setSelected(id)
  }
  function override(kind: OverrideChange['kind'] | null) {
    if (moves.moving) return
    moves.clearNote()
    setChoice(null)
    setOverriding(kind)
  }
  function pick(cell: MapCell | null) {
    if (moves.moving) return
    const found = cell && under(cell)
    if (found && found.id !== selected && !overriding) select(found.id)
    else if (overriding === 'movement' && cell) return
    else if (mover && cell && !same(cell, mover.position)) {
      moves.clearNote()
      setChoice({ cell, mover: mover.id, revision })
    } else if (chosen) setChoice(null)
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

  function ruler() {
    if (!mover) return aim ? place(aim) + (there ? ' · ' + there.label + '. Choose it to move it.' : '')
      : 'Choose a creature on the map or in the list.'
    const name = nameOf(mover.id)
    if (overriding === 'movement') return 'Set how far ' + name + ' can still move.'
    if (overriding) return !target ? 'Choose any free tile. Distance, walls and enemies on the way do not matter.'
      : here ? name + ' is here, at ' + place(target) + '.' : obstacle ?? 'Put ' + name + ' at ' + place(target) + '. No movement is spent.'
    if (moves.loading) return 'Checking where ' + name + ' can go…'
    if (!target) return mover.remainingFeet ? 'Point at a tile, or focus the map and use the arrow keys.' : name + ' has no movement left.'
    if (here) return name + ' is here, at ' + place(target) + '.'
    if (cost !== undefined) return place(target) + ' costs ' + cost + ' ft. ' + (mover.remainingFeet - cost) + ' ft left after moving.'
    if (!moves.range) return place(target)
    return obstacle ?? place(target) + ' cannot be reached with ' + mover.remainingFeet + ' ft left.'
  }

  // Pointing at someone else shows their space. Otherwise show where the chosen creature would stand.
  const other = !!there && there.id !== selected && !overriding
  const aimed = other ? there : aim && { at: aim, sizeCells: size }
  return <div className="map-preview skirmish">
    <header>
      <div>
        <div className="eyebrow">SKIRMISH · MAP REVISION {view.sourceRevision}</div>
        <h1 ref={heading} tabIndex={-1}>{document.name}</h1>
      </div>
      {levels.length > 1 && <FloorPicker levels={levels} level={level} tavern={tavern} onChange={tile.changeLevel} />}
    </header>
    <div className="walk-layout">
      <SkirmishBoard document={document} level={level} pieces={pieces} selected={selected}
        aim={aimed && !same(aimed.at, chosen) ? { ...aimed, blocked: blocked && !chosen && !other } : null}
        chosen={chosen && { at: chosen, sizeCells: size,
          blocked: overriding && mover ? !!inTheWay(mover.id, chosen) : blocked }}
        notice="Local skirmish" tool={{
          label: 'Skirmish map. Arrows move the cursor along the grid, brackets change floor, Enter selects a creature or chooses its destination, and Enter again confirms the move. Escape cancels.',
          hint: 'Arrows aim · [ ] floor · Enter selects, chooses, then confirms · Esc cancels',
          overlay: moves.range && !overriding && <RouteOverlay level={level} reachable={moves.range.reachable} passing={moves.range.passing}
            path={moves.path} size={size} />,
          onHover: tile.onHover,
          onPick: cell => { tile.byPointer(); pick(cell) },
          onKey,
        }} />
      <div className="skirmish-side">
        <section className="walk-panel" aria-label="Movement">
          <p className="walk-budget" role="status" aria-label="Remaining movement">
            {mover ? <><strong>{mover.remainingFeet} ft</strong> left for {nameOf(mover.id)}</> : 'No creature selected'}</p>
          <p className="walk-ruler" role="status" aria-label="Path ruler">{ruler()}</p>
          {moves.path && <ol className="walk-path" aria-label="Route">
            {moves.path.map(p => <li key={coord(p.cell)}>
              <span>{place(p.cell)}{moves.range && canPass(moves.range, p.cell) && ' · passing through'}</span><span>{p.costFeet} ft</span>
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
            <button className="gold" aria-disabled={!chosen || !moves.ready} onClick={() => { if (chosen) moves.confirm() }}>
              {moves.moving ? 'Moving…' : chosen && cost !== undefined ? 'Confirm move · ' + cost + ' ft' : 'Choose a tile to move'}
            </button>
            <button aria-disabled={!chosen || moves.busy} onClick={() => { if (!moves.busy) setChoice(null) }}>Cancel</button>
          </div>}
          {mover && <button ref={toggle} aria-expanded={!!overriding} aria-disabled={moves.moving} onClick={() => override(overriding ? null : 'place')}>
            {overriding ? 'Back to normal movement' : 'DM override'}</button>}
          {/* The buttons and this region stay mounted, so focus survives a move and the result is announced. */}
          <p role="status" aria-label="Last move">{moves.note?.tone === 'status' && moves.note.text}</p>
          {moves.note?.tone === 'alert' && <p role="alert">{moves.note.text}</p>}
          {error && <p role="alert">Cannot check the latest positions. {error}</p>}
          {!overriding && !!moves.range?.passing.length && <small>Outlined tiles can be passed through. A move cannot end there.</small>}
          {size > 1 && <small>Large creature: point where its top corner should go, as seen before turning the camera. The outline shows its whole space.</small>}
        </section>
        <section className="walk-panel" aria-label="Creatures">
          <h2>Creatures · {combatants.length}</h2>
          <ul className="skirmish-list">{combatants.map((c, i) => <li key={c.id}>
            <button aria-pressed={selected === c.id} disabled={moves.moving} onClick={() => select(selected === c.id ? null : c.id)}>
              <Emblem emblem={c.emblem} />
              <span>{pieces[i].label}<small>{side(c.kind)} · {c.sizeCells} × {c.sizeCells}</small>
                <small>{place(c.position)}</small><small>{c.remainingFeet} of {c.speedFeet} ft left</small></span>
            </button>
          </li>)}</ul>
          <div className="walk-actions">
            <button disabled={moves.busy} onClick={moves.refresh}>{busy ? 'Refreshing…' : 'Refresh'}</button>
            <button disabled={moves.busy} onClick={prepare}>Set up another</button>
          </div>
          <small>Movement does not refill yet, but a DM override can set it. Another start or an API restart ends the skirmish.</small>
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

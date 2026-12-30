import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { MapCell, SkirmishView } from '../../../../../shared/protocol'
import { FloorPicker } from '../maps/FloorPicker'
import { tileName } from '../maps/floors'
import { isTavern } from '../maps/tavern'
import { Emblem } from '../profiles/Sheet'
import { levelsOf, useTileAim } from '../walks/useTileAim'
import { SkirmishBoard } from './SkirmishBoard'
import { covers, labels, side } from './roster'

/** The confirmed state of one skirmish. Movement controls come next. */
export function Overview({ view, started, busy, error, refresh, prepare }: {
  view: SkirmishView
  started: boolean
  busy: boolean
  error?: string
  refresh: () => void
  prepare: () => void
}) {
  const { document, combatants } = view
  const levels = useMemo(() => levelsOf(document.mapData), [document])
  const tavern = useMemo(() => isTavern(document), [document])
  const pieces = useMemo(() => {
    const names = labels(combatants)
    return combatants.map((c, i) => ({ id: c.id, label: names[i], kind: c.kind, at: c.position, sizeCells: c.sizeCells }))
  }, [combatants])
  const tile = useTileAim(document.mapData, levels)
  const { aim } = tile
  const [selected, setSelected] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  // The start button is gone, so move focus to the new screen.
  useEffect(() => { if (started) heading.current?.focus() }, [started])

  const under = (cell: MapCell) => pieces.find(p => covers(p, cell))
  const there = aim && under(aim)
  const pick = (cell: MapCell | null) => setSelected(cell && under(cell)?.id || null)
  function onKey(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return false
    if (tile.steer(event, (pieces.find(p => p.id === selected) ?? pieces[0]).at)) return true
    if (event.key === 'Enter' || event.key === 'Escape') {
      pick(event.key === 'Enter' ? aim : null)
      return true
    }
    return false
  }

  return <div className="map-preview skirmish">
    <header>
      <div>
        <div className="eyebrow">SKIRMISH · MAP REVISION {view.sourceRevision}</div>
        <h1 ref={heading} tabIndex={-1}>{document.name}</h1>
      </div>
      {levels.length > 1 && <FloorPicker levels={levels} level={tile.level} tavern={tavern} onChange={tile.changeLevel} />}
    </header>
    <div className="walk-layout">
      <SkirmishBoard document={document} level={tile.level} pieces={pieces} selected={selected}
        aim={aim ? { at: there?.at ?? aim, sizeCells: there?.sizeCells ?? 1, blocked: false } : null}
        notice="Local skirmish" tool={{
          label: 'Skirmish map. Arrows move the cursor along the grid, brackets change floor, Enter selects a creature and Escape clears the selection.',
          hint: 'Arrows aim · [ ] floor · Enter selects · Esc clears',
          onHover: tile.onHover,
          onPick: cell => { tile.byPointer(); pick(cell) },
          onKey,
        }} />
      <section className="walk-panel" aria-label="Creatures">
        <h2>Creatures · {combatants.length}</h2>
        <p className="walk-ruler" role="status" aria-label="Tile">
          {aim ? tileName(aim, tavern) + (there ? ' · ' + there.label : '') : 'Choose a creature on the map or in this list.'}</p>
        <ul className="skirmish-list">{combatants.map((c, i) => <li key={c.id}>
          <button aria-pressed={selected === c.id} onClick={() => setSelected(selected === c.id ? null : c.id)}>
            <Emblem emblem={c.emblem} />
            <span>{pieces[i].label}<small>{side(c.kind)} · {c.sizeCells} × {c.sizeCells}</small>
              <small>{tileName(c.position, tavern)}</small><small>{c.remainingFeet} of {c.speedFeet} ft left</small></span>
          </button>
        </li>)}</ul>
        {error && <p role="alert">{error}</p>}
        <div className="walk-actions">
          <button disabled={busy} onClick={refresh}>{busy ? 'Refreshing…' : 'Refresh'}</button>
          <button disabled={busy} onClick={prepare}>Set up another</button>
        </div>
        <small>Kept in memory. Another start or an API restart ends it.</small>
      </section>
    </div>
  </div>
}

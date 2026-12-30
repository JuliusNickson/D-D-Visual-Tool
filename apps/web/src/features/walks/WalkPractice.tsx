import { useMemo, useState, type KeyboardEvent } from 'react'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { MapCell, WalkView } from '../../../../../shared/protocol'
import { BattlefieldView, type TileTool } from '../../engine/Battlefield'
import type { SceneToken } from '../../engine/sceneData'
import { templateScene } from '../../engine/templateScene'
import { FloorPicker } from '../maps/FloorPicker'
import { tileName } from '../maps/floors'
import { cellKey, costTo } from './walks'
import { levelsOf, useTileAim } from './useTileAim'
import { useWalk } from './useWalk'
import { WalkOverlay } from './WalkOverlay'
import './walks.css'

const map = lanternTavern.mapData
const levels = levelsOf(map)
const floors = new Set(map.surfaces.map(cellKey))
const place = (cell: MapCell) => tileName(cell, true)
const same = (a: MapCell | null, b: MapCell | null) => !!a && !!b && cellKey(a) === cellKey(b)

type Choice = { cell: MapCell; walk: string; revision: number }

export default function WalkPractice() {
  const tile = useTileAim(map, levels)
  const { level, aim } = tile
  const [choice, setChoice] = useState<Choice | null>(null)
  // A choice belongs to one revision. Any confirmed change drops it.
  const chosenIn = (view?: WalkView) =>
    choice && view && choice.walk === view.id && choice.revision === view.revision ? choice.cell : null

  const walk = useWalk(view => {
    const chosen = chosenIn(view)
    const target = chosen ?? aim
    return { target: same(target, view.position) ? null : target, asked: !!chosen }
  }, place)
  const { view, session } = walk
  const chosen = chosenIn(view)
  const target = chosen ?? aim
  const here = !!view && same(target, view.position)
  const cost = view && target ? costTo(view, target) : undefined
  const blocked = !!view && !!target && !here && cost === undefined
  const ready = !!chosen && !!walk.path && !walk.busy && !walk.unsure && !walk.expired

  const base = useMemo(() => {
    const scene = templateScene(lanternTavern, level, true)
    // Start markers would hide the walker and the cost label.
    return { ...scene, template: scene.template && { ...scene.template, spawns: [] }, notice: 'Practice only' }
  }, [level])
  const position = view?.position
  const route = walk.travelled
  const scene = useMemo(() => {
    const walker: SceneToken[] = position ? [{
      id: 'walker', name: 'Walker', team: 'ally', role: 'walker', cell: position, facingYaw: 0,
      assetId: 'token_base_generic', controllable: false, route, hidden: level !== null && level !== position.z,
    }] : []
    return { ...base, tokens: walker }
  }, [base, level, position, route])

  function choose(cell: MapCell | null) {
    if (!view || walk.busy) return
    walk.clearNote()
    setChoice(cell && !same(cell, view.position) ? { cell, walk: view.id, revision: view.revision } : null)
  }
  function onKey(event: KeyboardEvent) {
    if (!view || event.ctrlKey || event.metaKey || event.altKey) return false
    if (tile.steer(event, view.position)) return true
    if (event.key === 'Escape') {
      choose(null)
      return true
    }
    if (event.key === 'Enter') {
      if (event.repeat) return true
      if (chosen && (!aim || same(aim, chosen))) walk.confirm(chosen)
      else if (aim) choose(aim)
      return true
    }
    return false
  }

  const tool: TileTool | undefined = view && {
    label: 'Walking practice. Arrows move the cursor along the grid, brackets change floor, Enter chooses a tile and Enter again confirms the move. Escape cancels.',
    hint: 'Arrows aim · [ ] floor · Enter chooses, then confirms · Esc cancels',
    overlay: <WalkOverlay level={level} reachable={view.reachable} path={walk.path} aim={aim} chosen={chosen} blocked={blocked} />,
    onHover: tile.onHover,
    onPick: cell => {
      tile.byPointer()
      choose(cell)
    },
    onKey,
  }

  let ruler = 'Point at a tile, or focus the map and use the arrow keys.'
  if (view && target) {
    if (here) ruler = 'The walker is here, at ' + place(target) + '.'
    else if (cost !== undefined) ruler = place(target) + ' costs ' + cost + ' ft. ' + (view.remainingFeet - cost) + ' ft left after moving.'
    else if (!floors.has(cellKey(target))) ruler = place(target) + ' has no floor to stand on.'
    else ruler = place(target) + ' cannot be reached with ' + view.remainingFeet + ' ft left.'
  } else if (view && !view.remainingFeet) ruler = 'No movement left.'

  function start() {
    if (!view || window.confirm('Start again? This replaces the current walk in every tab.')) walk.start()
  }

  return <div className="map-preview walk-practice">
    <header>
      <div>
        <div className="eyebrow">LANTERN TAVERN · LOCAL DM</div>
        <h1>Walk practice</h1>
      </div>
      <FloorPicker levels={levels} level={level} tavern onChange={tile.changeLevel} />
    </header>
    <div className="walk-layout">
      <BattlefieldView scene={scene} tool={tool} />
      <section className="walk-panel" aria-label="Movement">
        {session.isPending && <p role="status">Connecting…</p>}
        {session.error && <p role="alert">{session.error.message}</p>}
        {session.data === null && <p>Walking practice needs the local editor API. You can still look around the tavern.</p>}
        {(session.error || session.data === null) &&
          <button disabled={session.isFetching} onClick={() => session.refetch()}>Reconnect</button>}
        {walk.opening && <p role="status">Opening your walk…</p>}

        {view && <>
          <p className="walk-budget" role="status" aria-label="Remaining movement"><strong>{view.remainingFeet} ft</strong> left</p>
          <p className="walk-ruler" role="status" aria-label="Path ruler">{ruler}</p>
          {walk.path && cost !== undefined && <ol className="walk-path" aria-label="Route">
            {walk.path.map(p => <li key={cellKey(p.cell)}><span>{place(p.cell)}</span><span>{p.costFeet} ft</span></li>)}
          </ol>}
          {walk.routeError && <p role="alert">{walk.routeError.message}</p>}
          <div className="walk-actions">
            <button className="gold" aria-disabled={!ready} onClick={() => { if (ready && chosen) walk.confirm(chosen) }}>
              {walk.moving ? 'Moving…' : chosen && cost !== undefined ? 'Confirm move · ' + cost + ' ft' : 'Choose a tile to move'}
            </button>
            <button aria-disabled={!chosen || walk.busy} onClick={() => choose(null)}>Cancel</button>
          </div>
        </>}

        {/* Both buttons above stay mounted so keyboard focus survives a move. This region stays so it is announced. */}
        <p role="status" aria-label="Last move">{walk.note?.tone === 'status' && walk.note.text}</p>
        {walk.note?.tone === 'alert' && <p role="alert">{walk.note.text}</p>}
        {walk.expired && <p role="alert">This walk has ended or was replaced. Start a new one to continue.</p>}
        {walk.readError && !walk.expired && <p role="alert">Cannot check the walker’s position. {walk.readError.message}</p>}
        {session.data && <div className="walk-actions">
          {(view || walk.readError) && !walk.expired && <button disabled={walk.busy} onClick={walk.refresh}>Refresh position</button>}
          <button className={view ? undefined : 'gold'} disabled={walk.busy} onClick={start}>{view ? 'Restart walk' : 'Start walk'}</button>
        </div>}
        {session.data && !view && <small>Starting replaces a walk that is open in another tab.</small>}
      </section>
    </div>
  </div>
}

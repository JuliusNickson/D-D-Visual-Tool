import type { Travel, Effect } from './roster'
import { directions, MAX_FEET } from './roster'

export type Mode = Travel | Effect['kind']
const modes = [['walk', 'Walk'], ['flight', 'Fly'], ['teleport', 'Teleport'], ['force', 'Push']] as const
export function MovementControls({ mode, busy, flight, distance, direction, onMode, onDistance, onDirection }: {
  mode: Mode
  busy: boolean
  flight: boolean
  distance: string
  direction: string
  onMode: (mode: Mode) => void
  onDistance: (feet: string) => void
  onDirection: (dir: string) => void
}) {
  const push = mode === 'force'
  return <>
    <div className="travel-modes" role="group" aria-label="Movement type">
      {modes.map(([key, name]) => <button key={key} aria-pressed={mode === key}
        disabled={busy || (key === 'flight' && !flight)}
        onClick={() => onMode(key)}>
        {name}</button>)}
    </div>
    {(push || mode === 'teleport') && <div className="effect-fields">
      {push && <label>Push direction
        <select value={direction} disabled={busy} onChange={e => onDirection(e.target.value)}>
          <option value="">Choose direction</option>
          {directions.map(([name, x, y]) => <option key={name} value={name}>{name} ({x}, {y})</option>)}
        </select></label>}
      <label>{push ? 'Push distance (ft)' : 'Teleport range (ft)'}
        <input type="number" min={push ? 5 : 1} max={MAX_FEET} step={push ? 5 : 1} disabled={busy}
          value={distance} onChange={e => onDistance(e.target.value)} /></label>
      <small>{push ? 'Directions follow the grid. North is −Y, east is +X.' : 'Check visibility and ability range before confirming.'} Neither allowance is spent.</small>
    </div>}
  </>
}

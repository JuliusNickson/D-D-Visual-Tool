import { MAX_FEET, type Effect, type Travel } from './roster'

export type Mode = Travel | Effect['kind']
export type Heading = { dx: number; dy: number }

const modes: [Mode, string][] = [['walk', 'Walk'], ['fly', 'Fly'], ['teleport', 'Teleport'], ['push', 'Push']]
// Laid out as on the board seen from above. North is toward smaller y.
const compass: ([string, string, number, number] | null)[] = [
  ['NW', 'North-west', -1, -1], ['N', 'North', 0, -1], ['NE', 'North-east', 1, -1],
  ['W', 'West', -1, 0], null, ['E', 'East', 1, 0],
  ['SW', 'South-west', -1, 1], ['S', 'South', 0, 1], ['SE', 'South-east', 1, 1],
]

export function ModePicker({ mode, canFly, onMode }: { mode: Mode; canFly: boolean; onMode: (mode: Mode) => void }) {
  return <fieldset className="skirmish-modes">
    <legend>How it moves</legend>
    {modes.map(([value, name]) => <label key={value}>
      <input type="radio" name="movement-mode" checked={mode === value} disabled={value === 'fly' && !canFly} onChange={() => onMode(value)} />
      {name}{value === 'fly' && !canFly && ' · cannot fly'}
    </label>)}
  </fieldset>
}

export function TeleportFields({ range, onRange }: { range: string; onRange: (range: string) => void }) {
  return <label className="skirmish-feet">Teleport range in feet, 1–{MAX_FEET}
    <input inputMode="numeric" value={range} placeholder="e.g. 30" onChange={event => onRange(event.target.value)} /></label>
}

export function PushFields({ heading, onHeading, distance, onDistance }: {
  heading: Heading | null
  onHeading: (heading: Heading) => void
  distance: string
  onDistance: (distance: string) => void
}) {
  return <>
    <fieldset className="skirmish-compass">
      <legend>Push direction</legend>
      <div>{compass.map(point => point ? <label key={point[0]}>
        <input type="radio" name="push-direction" aria-label={point[1]} checked={heading?.dx === point[2] && heading.dy === point[3]}
          onChange={() => onHeading({ dx: point[2], dy: point[3] })} />{point[0]}
      </label> : <span key="center" />)}</div>
    </fieldset>
    <label className="skirmish-feet">Push distance in feet, steps of 5
      <input inputMode="numeric" value={distance} placeholder="e.g. 10" onChange={event => onDistance(event.target.value)} /></label>
    <small>North is up in the top-down view before turning the camera.</small>
  </>
}

import { floorName } from './floors'

export function FloorPicker({ levels, level, tavern, onChange }: {
  levels: number[]
  level: number | null
  tavern: boolean
  onChange: (level: number | null) => void
}) {
  return <div className="map-levels" role="group" aria-label="Visible floors">
    {[null, ...levels].map(z => (
      <button key={z ?? 'all'} aria-pressed={level === z} onClick={() => onChange(z)}>
        {z === null ? 'All floors' : floorName(z, tavern) + (z === 0 ? '' : ' · ' + z * 5 + ' ft')}
      </button>
    ))}
  </div>
}

import { useMemo, useState } from 'react'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import { BattlefieldView } from '../../engine/Battlefield'
import { templateScene } from '../../engine/templateScene'

const { mapData, name } = lanternTavern
const levels = [...new Set(mapData.surfaces.map(s => s.z))].sort((a, b) => a - b)

export default function MapPreview() {
  const [level, setLevel] = useState<number | null>(null)
  const scene = useMemo(() => templateScene(lanternTavern, level), [level])
  return <div className="map-preview">
    <header>
      <div>
        <div className="eyebrow">MAPS · READ-ONLY</div>
        <h1>{name}</h1>
      </div>
      <div className="map-levels" role="group" aria-label="Visible floors">
        {[null, ...levels].map(z => (
          <button key={z ?? 'all'} aria-pressed={level === z} onClick={() => setLevel(z)}>
            {z === null ? 'All floors' : z === 0 ? 'Ground' : z === 1 ? 'Landing · 5 ft' : 'Balcony · 10 ft'}
          </button>
        ))}
      </div>
    </header>
    <BattlefieldView scene={scene} />
    <section aria-label="Spawn markers" className="map-legend">
      <span className="eyebrow">SPAWNS</span>
      {scene.template?.spawns.map(({ id, label, at }) => (
        <span key={id}><strong>{label}</strong> ({at.x}, {at.y}) · {at.z * 5} ft</span>
      ))}
    </section>
  </div>
}

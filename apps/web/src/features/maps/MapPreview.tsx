import { useMemo, useState } from 'react'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { MapTemplate } from '../../../../../shared/protocol'
import { BattlefieldView } from '../../engine/Battlefield'
import { templateScene } from '../../engine/templateScene'

export default function MapPreview({ document }: { document: MapTemplate }) {
  const [level, setLevel] = useState<number | null>(null)
  const levels = [...new Set(document.mapData.surfaces.map(s => s.z))].sort((a, b) => a - b)
  const tavern = useMemo(() => document.mapData === lanternTavern.mapData
    || JSON.stringify(document.mapData) === JSON.stringify(lanternTavern.mapData), [document])
  const scene = useMemo(() => templateScene(document, level, tavern), [document, level, tavern])
  const label = (z: number) => {
    if (z === 0) return 'Ground'
    const title = tavern ? (z === 1 ? 'Landing' : 'Balcony') : 'Level ' + z
    return title + ' · ' + z * 5 + ' ft'
  }
  return <div className="map-preview">
    <header>
      <div>
        <div className="eyebrow">MAP PREVIEW · READ-ONLY</div>
        <h1>{document.name}</h1>
      </div>
      {levels.length > 1 && <div className="map-levels" role="group" aria-label="Visible floors">
        {[null, ...levels].map(z => (
          <button key={z ?? 'all'} aria-pressed={level === z} onClick={() => setLevel(z)}>
            {z === null ? 'All floors' : label(z)}
          </button>
        ))}
      </div>}
    </header>
    <BattlefieldView scene={scene} />
    {!!scene.template?.spawns.length && <section aria-label="Spawn markers" className="map-legend">
      <span className="eyebrow">SPAWNS</span>
      {scene.template.spawns.map(({ id, label, at }) => (
        <span key={id}><strong>{label}</strong> ({at.x}, {at.y}) · {at.z * 5} ft</span>
      ))}
    </section>}
  </div>
}

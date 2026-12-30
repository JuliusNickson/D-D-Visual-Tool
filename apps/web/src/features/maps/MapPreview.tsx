import { useMemo, useState } from 'react'
import type { MapTemplate } from '../../../../../shared/protocol'
import { BattlefieldView } from '../../engine/Battlefield'
import { templateScene } from '../../engine/templateScene'
import { FloorPicker } from './FloorPicker'
import { isTavern } from './tavern'

export default function MapPreview({ document }: { document: MapTemplate }) {
  const [level, setLevel] = useState<number | null>(null)
  const levels = [...new Set(document.mapData.surfaces.map(s => s.z))].sort((a, b) => a - b)
  const tavern = useMemo(() => isTavern(document), [document])
  const scene = useMemo(() => templateScene(document, level, tavern), [document, level, tavern])
  return <div className="map-preview">
    <header>
      <div>
        <div className="eyebrow">MAP PREVIEW · READ-ONLY</div>
        <h1>{document.name}</h1>
      </div>
      {levels.length > 1 && <FloorPicker levels={levels} level={level} tavern={tavern} onChange={setLevel} />}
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

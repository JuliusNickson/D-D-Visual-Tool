import { Line } from '@react-three/drei'
import type { CombatantView, MapCell } from '../../../../../shared/protocol'
import { spaceCenter } from '../../engine/coordinates'
import { Tiles } from '../walks/WalkOverlay'
import type { Targeting } from './useTargeting'

function point(cell: MapCell, size = 1): [number, number, number] {
  const [x, y, z] = spaceCenter(cell, size)
  return [x, y + 0.16, z]
}

/** Draw the server's floor cells and the DM's current picks as separate layers. */
export function TargetOverlay({ aim, roster, level }: {
  aim: Targeting; roster: CombatantView[]; level: number | null
}) {
  const { result, actor, tool, targets } = aim
  if (!result || !actor || !tool) return null
  const visible = (at: MapCell) => level === null || at.z === level
  const to = tool.shape === 'creature' ? roster.find(c => c.id === tool.target) : null
  const end = to?.position ?? tool.origin
  return <group userData={{ gameplay: 'ignore' }}>
    <Tiles cells={result.cells.filter(visible)} />
    {visible(end) && <mesh position={point(end, to?.sizeCells)} rotation-x={-Math.PI / 2}>
      <ringGeometry args={[0.19, 0.26, 32]} />
      <meshBasicMaterial color="#ffe3a1" />
    </mesh>}
    {visible(actor.position) && visible(end) && result.distanceFt > 0 &&
      <Line points={[point(actor.position, actor.sizeCells), point(end, to?.sizeCells)]}
        dashed dashSize={0.2} gapSize={0.09} lineWidth={3} color="#ffe3a1" />}
    {targets.filter(c => visible(c.position)).map(c =>
      <mesh key={c.id} position={point(c.position, c.sizeCells)} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[0.53 * c.sizeCells, 0.65 * c.sizeCells, 4]} />
        <meshBasicMaterial color="#ffb979" />
      </mesh>)}
  </group>
}

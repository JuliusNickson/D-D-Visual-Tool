import { useLayoutEffect, useMemo, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import { Matrix4, Object3D, type InstancedMesh } from 'three'
import type { CombatView, MapCell } from '../../../../../shared/protocol'
import { cellCenter, edgePlacement } from '../../engine/coordinates'
import { coord, footprint } from '../maps/geometry'
import { Tiles } from '../walks/WalkOverlay'
import type { Fixture } from './destruction'

function Marks({ matrices, color }: { matrices: Matrix4[]; color: string }) {
  const ref = useRef<InstancedMesh>(null)
  const invalidate = useThree(state => state.invalidate)
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix))
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
    invalidate()
  }, [matrices, invalidate])
  if (!matrices.length) return null
  return <instancedMesh ref={ref} args={[undefined, undefined, matrices.length]}>
    <boxGeometry /><meshStandardMaterial color={color} />
  </instancedMesh>
}

/** Broken walls use the normal map model. Only leave wood fragments where a floor remains. */
export function TerrainOverlay({ view, item, preview, level }: {
  view: CombatView; item?: Fixture; preview?: MapCell[]; level: number | null
}) {
  const debris = useMemo(() => {
    const floors = new Set(view.document.mapData.surfaces.map(coord))
    const matrices: Matrix4[] = []
    const block = new Object3D()
    for (const obj of [...view.terrain.brokenEdges, ...view.terrain.brokenProps]) {
      if (level !== null && obj.at.z !== level) continue
      if ('side' in obj) {
        if (!floors.has(coord(obj.at))) continue
        const { position, rotationY } = edgePlacement(obj.at, obj.side)
        block.position.set(...position)
        block.position.y += 0.055
        block.rotation.y = rotationY
        block.scale.set(0.95, 0.11, 0.14)
        block.updateMatrix()
        matrices.push(block.matrix.clone())
      } else {
        for (const c of footprint(obj)) {
          if (!floors.has(coord(c))) continue
          for (const sign of [-1, 1]) {
            block.position.set(...cellCenter(c))
            block.position.x += sign * 0.16
            block.position.y += 0.05
            block.rotation.y = sign * 0.49
            block.scale.set(0.15, 0.1, 0.52)
            block.updateMatrix()
            matrices.push(block.matrix.clone())
          }
        }
      }
    }
    return matrices
  }, [view, level])
  const crosses = useMemo(() => (preview ?? []).flatMap(c => {
    if (level !== null && c.z !== level) return []
    const [x, y, z] = cellCenter(c)
    return [-1, 1].map(sign => new Matrix4().makeTranslation(x, y + 0.078, z)
      .multiply(new Matrix4().makeRotationY(sign * Math.PI / 4))
      .multiply(new Matrix4().makeScale(1.16, 0.024, 0.09)))
  }), [preview, level])
  const shown = item && (level === null || item.at.z === level)
  const edge = shown && 'side' in item && edgePlacement(item.at, item.side)
  return <group userData={{ gameplay: 'ignore' }}>
    <Marks matrices={debris} color="#a87448" />
    <Marks matrices={crosses} color="#ff7955" />
    {edge && <mesh position={edge.position} rotation-y={edge.rotationY}>
      <boxGeometry args={[1.04, 0.16, 0.34]} /><meshBasicMaterial color="#ffda87" />
    </mesh>}
    {shown && !edge && <Tiles cells={footprint(item)} hollow />}
  </group>
}

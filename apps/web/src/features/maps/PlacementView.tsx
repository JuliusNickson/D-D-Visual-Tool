import { useLayoutEffect, useMemo, useRef } from 'react'
import { Matrix4, type InstancedMesh } from 'three'
import type { MapData } from '../../../../../shared/protocol'
import { cellCenter, edgePlacement } from '../../engine/coordinates'
import { anchor, facingOf, footprint, type Item } from './geometry'

// Draw muted silhouettes of lower floors without adding pick targets.
export function LowerFloors({ map, level }: { map: MapData; level: number }) {
  const floors = useMemo(() => map.surfaces.filter(s => s.z < level), [map, level])
  const ref = useRef<InstancedMesh>(null)
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const matrix = new Matrix4()
    floors.forEach((p, i) => mesh.setMatrixAt(i, matrix.makeTranslation(...cellCenter(p))))
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [floors])
  if (!floors.length) return null
  return <instancedMesh ref={ref} args={[undefined, undefined, floors.length]}>
    <boxGeometry args={[0.96, 0.05, 0.96]} />
    <meshBasicMaterial color="#39494b" />
  </instancedMesh>
}

export function Ghost({ item, invalid }: { item: Item; invalid: boolean }) {
  const color = invalid ? '#ff805d' : '#81edc1'
  const material = <meshBasicMaterial color={color} transparent opacity={0.56} depthWrite={false} />
  if ('side' in item) {
    const edge = edgePlacement(item.at, item.side)
    return <group position={edge.position} rotation-y={edge.rotationY}>
      <mesh position-y={0.5}>
        <boxGeometry args={[1, 1, 0.16]} />{material}
      </mesh>
      <mesh position-y={1.08}>
        <boxGeometry args={[1, 0.09, 0.2]} /><meshBasicMaterial color={color} />
      </mesh>
    </group>
  }
  const cells = footprint(item)
  return <group>
    {cells.map(p => <group key={[p.x,p.y,p.z].join()} position={cellCenter(p)}>
      <mesh position-y={0.04}>
        <boxGeometry args={[0.9, 0.06, 0.9]} />{material}
      </mesh>
    </group>)}
    <group position={cellCenter(anchor(item))} rotation-y={facingOf(item) * Math.PI / 2}>
      {'lower' in item && <mesh position={[0, 0.5, 1]} rotation-x={-Math.PI / 4}>
        <boxGeometry args={[0.86, 0.07, Math.SQRT2]} />{material}
      </mesh>}
      <mesh position={[0, 0.17, 0.18]} rotation-x={Math.PI / 2}>
        <coneGeometry args={[0.17, 0.43, 4]} /><meshBasicMaterial color={color} />
      </mesh>
    </group>
  </group>
}

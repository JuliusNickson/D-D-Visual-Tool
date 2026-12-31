import { useRef } from 'react'
import { Edges } from '@react-three/drei'
import type { Group } from 'three'
import { edgePlacement } from '../../engine/coordinates'
import { SceneLabel } from '../../engine/SceneLabel'
import type { Door } from './doors'

function DoorTarget({ door, chosen, pickable }: { door: Door; chosen: boolean; pickable: boolean }) {
  const ref = useRef<Group>(null)
  const { at, side } = door.edge
  const { position, rotationY } = edgePlacement(at, side)
  // Pick an open door at its sill, so the squares behind the doorway stay clickable.
  const height = door.state === 'open' ? 0.14 : 1.05
  return <group ref={ref} position={position} rotation-y={rotationY}>
    {/* Three.js still raycasts invisible meshes. */}
    {pickable && <mesh visible={false} position-y={height / 2} userData={{ gameplay: 'door', doorId: door.id, cell: at }}>
      <boxGeometry args={[1, height, 0.3]} />
    </mesh>}
    {chosen && <mesh position-y={0.54}>
      <boxGeometry args={[1.06, 1.08, 0.3]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      <Edges color="#ffe3a1" />
    </mesh>}
    {door.state === 'locked' && <SceneLabel text="Locked" group={ref} />}
  </group>
}

/** Outlines the chosen door, names locked ones and makes doors clickable. The scene draws the doors. */
export function DoorOverlay({ doors, chosen, level, pickable }: {
  doors: Door[]; chosen: string | undefined; level: number | null; pickable: boolean
}) {
  return <>{doors.filter(d => level === null || d.edge.at.z === level).map(d =>
    <DoorTarget key={d.id} door={d} chosen={d.id === chosen} pickable={pickable} />)}</>
}

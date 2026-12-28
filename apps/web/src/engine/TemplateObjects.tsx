import { useRef } from 'react'
import { SceneLabel } from './SceneLabel'
import { Shape, type Group } from 'three'
import { cellCenter } from './coordinates'
import type { TemplateDetails } from './sceneData'

const slope = new Shape()
slope.moveTo(0, 0)
slope.lineTo(1, 0)
slope.lineTo(1, 1)
slope.closePath()

function Marker({ text, height = 0, forward = 0 }: { text: string; height?: number; forward?: number }) {
  const ref = useRef<Group>(null)
  return <group ref={ref} position={[0, height, forward]}><SceneLabel text={text} group={ref} /></group>
}

export function TemplateObjects({ details }: { details: TemplateDetails }) {
  return <group userData={{ gameplay: 'ignore' }}>
    {details.tables.map(({ position, rotationY }) => (
      <group key={position.join()} position={position} rotation-y={rotationY}>
        <mesh position-y={0.52}>
          <boxGeometry args={[1.84, 0.12, 0.88]} />
          <meshStandardMaterial color="#a86536" />
        </mesh>
        {[-0.76, 0.76].map(x => <mesh key={x} position={[x, 0.23, 0]}>
          <boxGeometry args={[0.16, 0.46, 0.68]} />
          <meshStandardMaterial color="#643d2a" />
        </mesh>)}
      </group>
    ))}
    {details.ramps.map(({ position, rotationY }) => (
      <group key={`${position.join()}:${rotationY}`} position={position} rotation-y={rotationY}>
        <mesh position={[0.5, 0, 0.5]} rotation-y={-Math.PI / 2}>
          <extrudeGeometry args={[slope, { depth: 1, bevelEnabled: false }]} />
          <meshStandardMaterial color="#927855" />
        </mesh>
        <Marker text="Ramp" height={1} forward={1} />
      </group>
    ))}
    {details.spawns.map(({ id, at, facing, label }) => (
      <group key={id} position={cellCenter(at)} rotation-y={facing * Math.PI / 2}>
        <mesh rotation-x={-Math.PI / 2} position-y={0.025}>
          <ringGeometry args={[0.28, 0.36, 32]} />
          <meshBasicMaterial color="#ffce7d" />
        </mesh>
        <mesh rotation-x={Math.PI / 2} position-y={0.04}>
          <coneGeometry args={[0.14, 0.38, 4]} />
          <meshBasicMaterial color="#ffe7b8" />
        </mesh>
        <Marker text={label} height={0.2} />
      </group>
    ))}
  </group>
}

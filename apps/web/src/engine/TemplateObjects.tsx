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

type Triple = [number, number, number]

function Timber({ at, size, color = '#845032' }: { at: Triple; size: Triple; color?: string }) {
  return <mesh position={at}>
    <boxGeometry args={size} />
    <meshStandardMaterial color={color} />
  </mesh>
}

// Decorative only, local to the bundled tavern. Leave the stair entrance at x=8–9 open.
function TavernBalcony() {
  return <group position={[7, 2, 2]}>
    {[0.1, 3.9].map(x => <group key={x} position-x={x}>
      {[0.1, 2.9].map(z => <group key={z} position-z={z}>
        <Timber at={[0, -1.05, 0]} size={[0.18, 1.9, 0.18]} />
        <Timber at={[0, -1.87, 0]} size={[0.26, 0.26, 0.26]} color="#77736a" />
        <Timber at={[0, -0.29, 0]} size={[0.26, 0.14, 0.26]} />
      </group>)}
      <Timber at={[0, -0.15, 1.5]} size={[0.18, 0.16, 3]} />
      <Timber at={[0, 0.53, 1.5]} size={[0.09, 0.09, 3]} color="#c68d50" />
      {[1, 2, 2.9].map(z => <Timber key={z} at={[0, 0.25, z]} size={[0.08, 0.5, 0.08]} />)}
    </group>)}
    <Timber at={[2, -0.15, 2.9]} size={[4, 0.16, 0.18]} />
    {[0.95, 2.05, 3].map(x => <Timber key={x} at={[x, 0.25, 2.9]} size={[0.08, 0.5, 0.08]} />)}
    <Timber at={[0.5, 0.53, 2.9]} size={[1, 0.09, 0.09]} color="#c68d50" />
    <Timber at={[3, 0.53, 2.9]} size={[2, 0.09, 0.09]} color="#c68d50" />
  </group>
}

export function TemplateObjects({ details }: { details: TemplateDetails }) {
  return <group userData={{ gameplay: 'ignore' }}>
    {details.tavern && (details.visibleLevel === null || details.visibleLevel === 2) && <TavernBalcony />}
    {details.tavern && (details.visibleLevel === null || details.visibleLevel === 1) && [8.1, 8.9].map(x => (
      <group key={x} position-x={x}>
        <Timber at={[0, 0.86, 6]} size={[0.16, 0.18, 2]} />
        <Timber at={[0, 0.4, 6.85]} size={[0.16, 0.8, 0.16]} />
        <Timber at={[0, 0.4, 5.15]} size={[0.16, 0.8, 0.16]} />
      </group>
    ))}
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

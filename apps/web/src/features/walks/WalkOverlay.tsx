import { useLayoutEffect, useRef } from 'react'
import { Line } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { Matrix4, RingGeometry, type Group, type InstancedMesh } from 'three'
import type { MapCell, WalkPoint } from '../../../../../shared/protocol'
import { cellCenter, spaceCenter } from '../../engine/coordinates'
import { SceneLabel } from '../../engine/SceneLabel'
import { TileHighlight } from '../../engine/TileHighlight'
import { cellKey } from './walks'

const lift = 0.09
// Shared by every hollow tile. Its first vertex sits at a corner.
const frame = new RingGeometry(0.52, 0.67, 4, 1, Math.PI / 4).rotateX(-Math.PI / 2)
const raised = (cell: MapCell, size: number): [number, number, number] => {
  const [x, y, z] = spaceCenter(cell, size)
  return [x, y + lift, z]
}

/** Filled tiles are stops. Hollow ones can only be crossed. */
export function Tiles({ cells, hollow = false }: { cells: MapCell[]; hollow?: boolean }) {
  const ref = useRef<InstancedMesh>(null)
  const invalidate = useThree(state => state.invalidate)
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const matrix = new Matrix4()
    cells.forEach((cell, i) => {
      const [x, y, z] = cellCenter(cell)
      mesh.setMatrixAt(i, matrix.makeTranslation(x, y + 0.012, z))
    })
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
    invalidate()
  }, [cells, invalidate])
  if (!cells.length) return null
  return <instancedMesh ref={ref} args={[undefined, undefined, cells.length]}>
    {hollow ? <primitive object={frame} attach="geometry" /> : <boxGeometry args={[0.8, 0.008, 0.8]} />}
    <meshBasicMaterial color="#58b8d8" transparent opacity={hollow ? 0.9 : 0.42} depthWrite={false} />
  </instancedMesh>
}

/** A cross, so a blocked tile does not depend on color alone. */
export function BlockedMark({ cell, size = 1, onTop = false }: { cell: MapCell; size?: number; onTop?: boolean }) {
  const [x, y, z] = spaceCenter(cell, size)
  return <group position={[x, y + lift, z]} scale={[size, 1, size]}>
    {[1, -1].map(side => <mesh key={side} rotation-y={side * Math.PI / 4} renderOrder={onTop ? 3 : 0}>
      <boxGeometry args={[0.9, 0.02, 0.1]} />
      <meshBasicMaterial color="#ff8f74" depthTest={!onTop} transparent={onTop} />
    </mesh>)}
  </group>
}

function Cost({ point, size }: { point: WalkPoint; size: number }) {
  const ref = useRef<Group>(null)
  return <group ref={ref} position={spaceCenter(point.cell, size)}><SceneLabel text={point.costFeet + ' ft'} group={ref} /></group>
}

/** Presentation only. Tiles, costs and the route come from Rust; hidden floors are just not drawn. */
export function RouteOverlay({ level, reachable, passing = [], path = [], size = 1 }: {
  level: number | null
  reachable: readonly WalkPoint[]
  /** Allied squares the route may cross without stopping. */
  passing?: readonly WalkPoint[]
  path?: readonly WalkPoint[]
  /** Width of the creature in cells. */
  size?: number
}) {
  const shown = (cell: MapCell) => level === null || cell.z === level
  // Keep a flight that leaves the visible floor, but drop segments entirely on another floor.
  const segments = path.slice(1).flatMap(({ cell }, i) =>
    shown(cell) || shown(path[i].cell) ? [raised(path[i].cell, size), raised(cell, size)] : [])
  const last = path.at(-1)
  return <group userData={{ gameplay: 'ignore' }}>
    <Tiles cells={reachable.map(p => p.cell).filter(shown)} />
    <Tiles hollow cells={passing.map(p => p.cell).filter(shown)} />
    {!!segments.length && <Line key={segments.join()} segments points={segments} color="#ffd98c" lineWidth={4} depthTest={false} renderOrder={2} />}
    {path.filter(p => shown(p.cell)).map(p => <mesh key={cellKey(p.cell)} position={raised(p.cell, size)} renderOrder={3}>
      <sphereGeometry args={[0.09, 12, 8]} />
      <meshBasicMaterial color="#fff1cf" depthTest={false} transparent />
    </mesh>)}
    {last && shown(last.cell) && <Cost point={last} size={size} />}
  </group>
}

export function WalkOverlay({ level, reachable, path, aim, chosen, blocked }: {
  level: number | null
  reachable: WalkPoint[]
  path?: WalkPoint[]
  aim: MapCell | null
  chosen: MapCell | null
  blocked: boolean
}) {
  const shown = (cell: MapCell) => level === null || cell.z === level
  const target = chosen ?? aim
  return <group userData={{ gameplay: 'ignore' }}>
    <RouteOverlay level={level} reachable={reachable} path={path} />
    {aim && shown(aim) && (!chosen || cellKey(aim) !== cellKey(chosen)) && <TileHighlight cell={aim} tone="hover" />}
    {chosen && shown(chosen) && <TileHighlight cell={chosen} tone="selected" />}
    {blocked && target && shown(target) && <BlockedMark cell={target} />}
  </group>
}

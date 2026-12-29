import { useThree } from '@react-three/fiber'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { InstancedMesh, Matrix4, Plane, Raycaster, Vector2, Vector3 } from 'three'
import type { MapData } from '../../../../../shared/protocol'
import { TileHighlight } from '../../engine/TileHighlight'
import { inside, line, type Change, type Point } from './floors'
import { nearestEdge, type Brush, type Facing, type Item } from './geometry'
import { Ghost, LowerFloors } from './PlacementView'

function Overlay({ points, erase }: { points: Point[]; erase: boolean }) {
  const ref = useRef<InstancedMesh>(null)
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const matrix = new Matrix4()
    points.forEach(({ x, y }, i) => mesh.setMatrixAt(i, matrix.makeTranslation(x + 0.5, 0.012, y + 0.5)))
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [points])
  if (!points.length) return null
  return <instancedMesh ref={ref} args={[undefined, undefined, points.length]}>
    <boxGeometry args={[0.94, 0.01, 0.94]} />
    <meshBasicMaterial color={erase ? '#f9896b' : '#75e3b3'} transparent opacity={0.65} depthWrite={false} />
  </instancedMesh>
}

type Props = {
  map: MapData
  tool: Brush
  level: number
  showLower: boolean
  ghost?: Item
  invalid: boolean
  cursor: Point
  move: (p: Point, edge: Facing, hover: boolean) => void
  apply: (points: Point[], edge?: Facing) => void
  preview: Change | null
  disabled: boolean
}

export function FloorGrid({ map, tool, level, showLower, ghost, invalid, cursor, move, apply, preview, disabled }: Props) {
  const { gl, camera } = useThree()
  const [stroke, setStroke] = useState<Point[]>([])
  const actions = useRef({ move, apply })
  useLayoutEffect(() => { actions.current = { move, apply } })
  const grid = useMemo(() => {
    const positions = []
    for (let x = 0; x <= map.width; x++) positions.push(x, 0, 0, x, 0, map.height)
    for (let y = 0; y <= map.height; y++) positions.push(0, 0, y, map.width, 0, y)
    return new Float32Array(positions)
  }, [map.width, map.height])

  useLayoutEffect(() => {
    const canvas = gl.domElement
    const plane = new Plane(new Vector3(0, 1, 0), -level)
    const ray = new Raycaster()
    const pos = new Vector3()
    let space = false
    let pointer: number | null = null
    let last: Point | null = null
    let edge: Facing | undefined
    const single = tool !== 'Paint' && tool !== 'Erase'
    const cells = new Map<string, Point>()
    function pick(e: PointerEvent) {
      const rect = canvas.getBoundingClientRect()
      ray.setFromCamera(new Vector2(2 * (e.clientX - rect.left) / rect.width - 1,
        1 - 2 * (e.clientY - rect.top) / rect.height), camera)
      if (!ray.ray.intersectPlane(plane, pos)) return null
      const p = { x: Math.floor(pos.x), y: Math.floor(pos.z) }
      return inside(map, p) ? p : null
    }
    function cancel() {
      space = false
      if (pointer === null) return
      const id = pointer
      pointer = null
      last = null
      cells.clear()
      setStroke([])
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    }
    function track(e: PointerEvent) {
      if (!e.isPrimary || disabled || (pointer !== null && pointer !== e.pointerId)) return
      const p = pick(e)
      if (p) {
        edge = nearestEdge(pos.x - p.x, pos.z - p.y)
        actions.current.move(p, edge, pointer === null)
      }
      if (pointer === null) return
      if (p) {
        if (p.x === last?.x && p.y === last.y) return
        if (single) cells.clear()
        for (const cell of line(single ? p : last ?? p, p)) cells.set(cell.x + ',' + cell.y, cell)
        setStroke([...cells.values()])
      }
      last = p
    }
    function down(e: PointerEvent) {
      if (pointer !== null) { cancel(); return }
      if (disabled || space || e.button !== 0 || tool === 'Pan' || !e.isPrimary) return
      // Capture before MapControls so a paint stroke never pans the camera.
      e.stopImmediatePropagation()
      canvas.closest<HTMLElement>('.canvas-wrap')?.focus({ preventScroll: true })
      if (!pick(e)) return
      pointer = e.pointerId
      canvas.setPointerCapture(pointer)
      track(e)
    }
    function up(e: PointerEvent) {
      if (pointer !== e.pointerId) return
      track(e)
      const points = [...cells.values()]
      const commit = last !== null
      cancel()
      if (commit && points.length) actions.current.apply(points, edge)
    }
    function key(e: KeyboardEvent) {
      if (e.code === 'Space' && document.activeElement?.contains(canvas)) {
        space = e.type === 'keydown'
        e.preventDefault()
      }
      if (e.key === 'Escape' || e.metaKey || e.ctrlKey) cancel()
    }
    canvas.addEventListener('pointerdown', down, true)
    canvas.addEventListener('pointermove', track)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', cancel)
    canvas.addEventListener('lostpointercapture', cancel)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', key, true)
    window.addEventListener('keyup', key, true)
    return () => {
      cancel()
      canvas.removeEventListener('pointerdown', down, true)
      canvas.removeEventListener('pointermove', track)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', cancel)
      canvas.removeEventListener('lostpointercapture', cancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('keyup', key, true)
    }
  }, [camera, gl, map, tool, level, disabled])

  return <>
    {showLower && <LowerFloors map={map} level={level} />}
    {ghost && <Ghost item={ghost} invalid={invalid} />}
    <group position-y={level}>
      <lineSegments position-y={0.001}>
        <bufferGeometry><bufferAttribute attach="attributes-position" args={[grid, 3]} /></bufferGeometry>
        <lineBasicMaterial color="#899b92" transparent opacity={0.42} />
      </lineSegments>
      <Overlay points={preview?.cells ?? stroke} erase={preview?.erase ?? tool === 'Erase'} />
    </group>
    <TileHighlight cell={{ ...cursor, z: level }} tone="selected" />
  </>
}

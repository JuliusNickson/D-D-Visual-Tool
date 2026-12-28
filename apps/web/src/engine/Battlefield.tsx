import { useGLTF } from '@react-three/drei'
import { Canvas, useThree } from '@react-three/fiber'
import { Component, Suspense, useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import * as THREE from 'three'
import { CAMERA_DISTANCE, cameraOffset, commandFromKey, defaultPose, type CameraCommand } from './cameraPose'
import { InstancedAsset } from './InstancedAsset'
import { MAP_SIZE, MOCK_BATTLEFIELD, MOCK_NOTICE, mockAssetIds } from './mockBattlefield'
import {
  firstResolvedHit,
  hoverStatus,
  selectionFromPick,
  selectionStatus,
  type GameplayHit,
  type GameplayNode,
} from './picking'
import { starterAssetUrl } from './starterAssets'
import { TacticalCamera, type CameraApi } from './TacticalCamera'
import { TileHighlight } from './TileHighlight'
import { TokenView } from './TokenView'

const INITIAL_POSE = defaultPose(MAP_SIZE)
const INITIAL_OFFSET = cameraOffset(INITIAL_POSE.polar, INITIAL_POSE.yaw, CAMERA_DISTANCE)

class SceneErrorBoundary extends Component<{ children: ReactNode }, { message: string | null }> {
  state = { message: null as string | null }
  static getDerivedStateFromError(error: Error) {
    return { message: error.message }
  }
  render() {
    if (this.state.message) {
      return <p role="alert">Battlefield assets could not be loaded. {this.state.message}</p>
    }
    return this.props.children
  }
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const apply = () => setReduced(query.matches)
    apply()
    query.addEventListener('change', apply)
    return () => query.removeEventListener('change', apply)
  }, [])
  return reduced
}

function BattlefieldPointer({
  onHover,
  onPick,
}: {
  onHover: (hit: GameplayHit | null) => void
  onPick: (hit: GameplayHit | null) => void
}) {
  const { camera, gl, scene } = useThree()
  const hoverRef = useRef(onHover)
  const pickRef = useRef(onPick)
  hoverRef.current = onHover
  pickRef.current = onPick
  useEffect(() => {
    const element = gl.domElement
    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let startX = 0
    let startY = 0
    let pointerId: number | null = null
    const sample = (event: PointerEvent): GameplayHit | null => {
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return null
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      return firstResolvedHit(
        raycaster.intersectObjects(scene.children, true).map((intersection) => ({
          node: intersection.object as GameplayNode,
          instanceId: intersection.instanceId,
          point: { x: intersection.point.x, y: intersection.point.y, z: intersection.point.z },
        })),
      )
    }
    const onMove = (event: PointerEvent) => {
      if (event.buttons !== 0) {
        if (pointerId === event.pointerId && Math.hypot(event.clientX - startX, event.clientY - startY) > 4) {
          pointerId = null
        }
        return
      }
      hoverRef.current(sample(event))
    }
    const onDown = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) {
        pointerId = null
        return
      }
      startX = event.clientX
      startY = event.clientY
      pointerId = event.pointerId
    }
    const onUp = (event: PointerEvent) => {
      if (event.button !== 0 || event.pointerId !== pointerId) return
      pointerId = null
      const dx = event.clientX - startX
      const dy = event.clientY - startY
      if (dx * dx + dy * dy > 16) return
      pickRef.current(sample(event))
    }
    const onLeave = () => {
      pointerId = null
      hoverRef.current(null)
    }
    element.addEventListener('pointermove', onMove)
    element.addEventListener('pointerdown', onDown)
    element.addEventListener('pointerup', onUp)
    element.addEventListener('pointerleave', onLeave)
    element.addEventListener('pointercancel', onLeave)
    return () => {
      element.removeEventListener('pointermove', onMove)
      element.removeEventListener('pointerdown', onDown)
      element.removeEventListener('pointerup', onUp)
      element.removeEventListener('pointerleave', onLeave)
      element.removeEventListener('pointercancel', onLeave)
    }
  }, [camera, gl, scene])
  return null
}

function BattlefieldScene({
  apiRef,
  reducedMotion,
  hoverCell,
  selectedCell,
  selectedTokenId,
  onHover,
  onPick,
  onViewChange,
}: {
  apiRef: RefObject<CameraApi | null>
  reducedMotion: boolean
  hoverCell: { x: number; y: number; z: number } | null
  selectedCell: { x: number; y: number; z: number } | null
  selectedTokenId: string | null
  onHover: (hit: GameplayHit | null) => void
  onPick: (hit: GameplayHit | null) => void
  onViewChange: (view: 'top-down' | 'isometric') => void
}) {
  return (
    <>
      <color attach="background" args={['#202629']} />
      <ambientLight intensity={0.72} />
      <directionalLight position={[12, 18, 8]} intensity={1.7} color="#d9a65e" />
      <directionalLight position={[-10, 8, -6]} intensity={0.4} color="#9cbac5" />
      <TacticalCamera apiRef={apiRef} mapSize={MAP_SIZE} reducedMotion={reducedMotion} onViewChange={onViewChange} />
      <Suspense fallback={null}>
        <InstancedAsset
          url={starterAssetUrl('dungeon_floor_stone')}
          placements={MOCK_BATTLEFIELD.floorPlacements}
          surfaces={MOCK_BATTLEFIELD.surfaces}
        />
        {MOCK_BATTLEFIELD.pieceGroups.map((group) => (
          <InstancedAsset
            key={group.assetId}
            url={starterAssetUrl(group.assetId)}
            placements={group.placements}
          />
        ))}
        {MOCK_BATTLEFIELD.tokens.map((token) => (
          <TokenView key={token.id} token={token} selected={selectedTokenId === token.id} />
        ))}
      </Suspense>
      {hoverCell ? <TileHighlight cell={hoverCell} tone="hover" /> : null}
      {selectedCell ? <TileHighlight cell={selectedCell} tone="selected" /> : null}
      <BattlefieldPointer onHover={onHover} onPick={onPick} />
    </>
  )
}

function applyCameraKey(api: CameraApi | null, key: string) {
  const command: CameraCommand | null = commandFromKey(key)
  if (!command || !api) return false
  api.apply(command)
  return true
}

export function Battlefield() {
  const reducedMotion = useReducedMotion()
  const cameraApi = useRef<CameraApi>(null)
  const [view, setView] = useState<'top-down' | 'isometric'>('isometric')
  const [hover, setHover] = useState<GameplayHit | null>(null)
  const [selectedCell, setSelectedCell] = useState<GameplayHit['cell'] | null>(null)
  const [selectedTokenId, setSelectedTokenId] = useState<string | null>(null)
  const onPick = useCallback((hit: GameplayHit | null) => {
    const next = selectionFromPick(MOCK_BATTLEFIELD.tokens, hit)
    setSelectedCell(next.cell)
    setSelectedTokenId(next.tokenId)
  }, [])
  const onHover = useCallback((hit: GameplayHit | null) => setHover(hit), [])
  const runCommand = (command: CameraCommand) => cameraApi.current?.apply(command)
  const topDown = view === 'top-down'
  return (
    <section className="battlefield" aria-label="3D battlefield">
      <div className="scene-toolbar">
        <span>20 × 20 LOCAL MOCK</span>
        <div className="toolbar-actions">
          <button type="button" onClick={() => runCommand({ type: 'rotate', direction: -1 })}>Rotate camera clockwise</button>
          <button type="button" onClick={() => runCommand({ type: 'rotate', direction: 1 })}>Rotate camera counterclockwise</button>
          <button type="button" onClick={() => runCommand({ type: 'toggle-pitch' })}>{topDown ? 'Isometric view' : 'Top-down view'}</button>
          <button type="button" onClick={() => runCommand({ type: 'reset' })}>Reset camera</button>
        </div>
      </div>
      <SceneErrorBoundary>
        <div
          className="canvas-wrap"
          tabIndex={0}
          role="application"
          aria-label="Tactical map. Arrow keys pan, plus and minus zoom, Q and E rotate by 90 degrees, T toggles top-down, R resets the camera."
          onPointerDown={(event) => event.currentTarget.focus()}
          onKeyDown={(event) => {
            if (applyCameraKey(cameraApi.current, event.key)) event.preventDefault()
          }}
        >
          <Canvas
            orthographic
            frameloop="demand"
            camera={{
              position: [
                INITIAL_POSE.target[0] + INITIAL_OFFSET[0],
                INITIAL_POSE.target[1] + INITIAL_OFFSET[1],
                INITIAL_POSE.target[2] + INITIAL_OFFSET[2],
              ],
              zoom: INITIAL_POSE.zoom,
              near: 0.1,
              far: 400,
            }}
            dpr={[1, 1.5]}
            fallback={<p className="canvas-fallback">WebGL is unavailable on this device.</p>}
          >
            <BattlefieldScene
              apiRef={cameraApi}
              reducedMotion={reducedMotion}
              hoverCell={hover?.cell ?? null}
              selectedCell={selectedCell}
              selectedTokenId={selectedTokenId}
              onHover={onHover}
              onPick={onPick}
              onViewChange={setView}
            />
          </Canvas>
        </div>
      </SceneErrorBoundary>
      <p className="scene-readout">
        <span>{topDown ? 'View: top-down' : 'View: isometric'}</span>
        <span>{hoverStatus(hover?.cell ?? null)}</span>
        <span role="status">{selectionStatus({ cell: selectedCell, tokenId: selectedTokenId }, MOCK_BATTLEFIELD.tokens)}</span>
        <span className="mock-note">{MOCK_NOTICE}</span>
      </p>
      <ul className="token-roster" aria-label="Mock tokens">
        {MOCK_BATTLEFIELD.tokens.map((token) => (
          <li key={token.id}>
            <button
              type="button"
              aria-pressed={selectedTokenId === token.id}
              onClick={() => onPick({ cell: token.cell, tokenId: token.id })}
            >
              {token.name}, {token.team}, cell {token.cell.x}, {token.cell.y}, elevation {token.cell.z}
            </button>
          </li>
        ))}
      </ul>
      <p className="scene-caption">Left-drag pans · Right-drag orbits · Scroll zooms · Click a tile or token · 1 square = 5 feet</p>
    </section>
  )
}

for (const assetId of mockAssetIds()) useGLTF.preload(starterAssetUrl(assetId))

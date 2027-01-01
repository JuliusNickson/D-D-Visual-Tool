import { useGLTF } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Component, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react'
import * as THREE from 'three'
import { CAMERA_DISTANCE, cameraOffset, commandFromKey, defaultPose, type CameraCommand } from './cameraPose'
import { InstancedAsset } from './InstancedAsset'
import { mockAssetIds } from './mockBattlefield'
import {
  firstResolvedHit,
  hoverStatus,
  selectionFromPick,
  selectionStatus,
  type GameplayHit,
  type GameplayNode,
} from './picking'
import { liveScene, previewScene, type SceneData, type SceneToken } from './sceneData'
import { starterAssetUrl } from './starterAssets'
import { TacticalCamera, type CameraApi } from './TacticalCamera'
import { TileHighlight } from './TileHighlight'
import { sameCell, type GridCell } from './coordinates'
import { TokenView } from './TokenView'
import { TemplateObjects } from './TemplateObjects'
import { useRoomSocket } from '../services/useRoomSocket'
import { useRoomStore } from '../stores/roomStore'

/** Lets a feature own tile input. The battlefield keeps the camera, scene and picking. */
export type TileTool = {
  label: string
  hint: string
  /** Drawn inside the scene. Every object must opt out of picking, except door targets. */
  overlay: ReactNode
  /** `moved` is false when the camera moved the board under a still pointer. */
  onHover: (cell: GridCell | null, moved: boolean) => void
  /** A door reports its ID and the square it belongs to. */
  onPick: (cell: GridCell | null, doorId?: string) => void
  /** Return true when the key was used. Other keys still control the camera. */
  onKey: (event: ReactKeyboardEvent) => boolean
}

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
  onHover: (hit: GameplayHit | null, moved: boolean) => void
  onPick: (hit: GameplayHit | null) => void
}) {
  const { camera, gl, invalidate, scene } = useThree()
  const hoverRef = useRef(onHover)
  const pickRef = useRef(onPick)
  hoverRef.current = onHover
  pickRef.current = onPick
  const raycaster = useMemo(() => new THREE.Raycaster(), [])
  // Last pointer position over the canvas. Null while outside it or while a button is held.
  const resting = useRef<{ clientX: number; clientY: number } | null>(null)
  const sampledView = useRef(new THREE.Matrix4())
  const currentView = useRef(new THREE.Matrix4())
  const sample = useCallback(({ clientX, clientY }: { clientX: number; clientY: number }): GameplayHit | null => {
    const rect = gl.domElement.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    raycaster.setFromCamera(new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    ), camera)
    return firstResolvedHit(
      raycaster.intersectObjects(scene.children, true).map((intersection) => ({
        node: intersection.object as GameplayNode,
        instanceId: intersection.instanceId,
        point: { x: intersection.point.x, y: intersection.point.y, z: intersection.point.z },
      })),
    )
  }, [camera, gl, raycaster, scene])

  // Camera commands and wheel zoom move the board under a still pointer without a pointermove.
  useFrame(() => {
    if (!resting.current) return
    camera.updateMatrixWorld()
    currentView.current.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    if (currentView.current.equals(sampledView.current)) return
    sampledView.current.copy(currentView.current)
    scene.updateMatrixWorld()
    hoverRef.current(sample(resting.current), false)
  })

  useEffect(() => {
    const element = gl.domElement
    let startX = 0
    let startY = 0
    let pointerId: number | null = null
    let lastX = NaN
    let lastY = NaN
    const rest = (event: PointerEvent) => {
      resting.current = event.buttons === 0 ? { clientX: event.clientX, clientY: event.clientY } : null
    }
    const onMove = (event: PointerEvent) => {
      rest(event)
      if (event.buttons !== 0) {
        if (pointerId === event.pointerId && Math.hypot(event.clientX - startX, event.clientY - startY) > 4) {
          pointerId = null
        }
        return
      }
      // Browsers can repeat the last position after a layout change.
      const moved = event.clientX !== lastX || event.clientY !== lastY
      lastX = event.clientX
      lastY = event.clientY
      hoverRef.current(sample(event), moved)
    }
    const onDown = (event: PointerEvent) => {
      rest(event)
      if (!event.isPrimary || event.button !== 0) {
        pointerId = null
        return
      }
      startX = event.clientX
      startY = event.clientY
      pointerId = event.pointerId
    }
    const onUp = (event: PointerEvent) => {
      rest(event)
      invalidate()
      if (event.button !== 0 || event.pointerId !== pointerId) return
      pointerId = null
      const dx = event.clientX - startX
      const dy = event.clientY - startY
      if (dx * dx + dy * dy > 16) return
      pickRef.current(sample(event))
    }
    const onLeave = () => {
      resting.current = null
      pointerId = null
      lastX = lastY = NaN
      hoverRef.current(null, true)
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
  }, [gl, invalidate, sample])
  return null
}

function BlockedCells({ cells }: { cells: SceneData['blocked'] }) {
  return (
    <group>
      {cells.map((cell) => (
        <mesh
          key={`${cell.x},${cell.y},${cell.z}`}
          position={[cell.x + 0.5, cell.z + 0.03, cell.y + 0.5]}
          rotation={[-Math.PI / 2, 0, 0]}
          userData={{ gameplay: 'ignore' }}
        >
          <planeGeometry args={[0.72, 0.72]} />
          <meshBasicMaterial color="#cd635e" transparent opacity={0.55} depthWrite={false} />
        </mesh>
      ))}
    </group>
  )
}

function BattlefieldScene({
  editor,
  tool,
  scene,
  apiRef,
  reducedMotion,
  hoverCell,
  selectedCell,
  selectedTokenId,
  onHover,
  onPick,
  onViewChange,
}: {
  editor?: ReactNode
  tool?: TileTool
  scene: SceneData
  apiRef: RefObject<CameraApi | null>
  reducedMotion: boolean
  hoverCell: { x: number; y: number; z: number } | null
  selectedCell: { x: number; y: number; z: number } | null
  selectedTokenId: string | null
  onHover: (hit: GameplayHit | null, moved: boolean) => void
  onPick: (hit: GameplayHit | null) => void
  onViewChange: (view: 'top-down' | 'isometric') => void
}) {
  return (
    <>
      <color attach="background" args={['#202629']} />
      <ambientLight intensity={0.72} />
      <directionalLight position={[12, 18, 8]} intensity={1.7} color="#d9a65e" />
      <directionalLight position={[-10, 8, -6]} intensity={0.4} color="#9cbac5" />
      <TacticalCamera apiRef={apiRef} mapSize={scene.mapSize} templateHeight={scene.template?.height} level={scene.template?.visibleLevel ?? 0} reducedMotion={reducedMotion} onViewChange={onViewChange} />
      <Suspense fallback={null}>
        <InstancedAsset
          url={starterAssetUrl('dungeon_floor_stone')}
          placements={scene.floorPlacements}
          surfaces={scene.surfaces}
        />
        {scene.pieceGroups.map((group) => (
          <InstancedAsset key={group.assetId} url={starterAssetUrl(group.assetId)} placements={group.placements} />
        ))}
        <BlockedCells cells={scene.blocked} />
        {scene.template && <TemplateObjects details={scene.template} />}
        {scene.tokens.map((token) => (
          <TokenView key={token.id} token={token} selected={selectedTokenId === token.id} reducedMotion={reducedMotion} />
        ))}
      </Suspense>
      {hoverCell && (!selectedCell || !sameCell(hoverCell, selectedCell)) ? <TileHighlight cell={hoverCell} tone="hover" /> : null}
      {selectedCell ? <TileHighlight cell={selectedCell} tone="selected" /> : null}
      {tool?.overlay}
      {editor ?? <BattlefieldPointer onHover={onHover} onPick={onPick} />}
    </>
  )
}

function applyCameraKey(api: CameraApi | null, key: string) {
  const command: CameraCommand | null = commandFromKey(key)
  if (!command || !api) return false
  api.apply(command)
  return true
}

function rosterLabel(token: SceneToken) {
  return `${token.name}, ${token.role}, cell ${token.cell.x}, ${token.cell.y}, elevation ${token.cell.z}`
}

export function BattlefieldView({
  editor,
  tool,
  scene,
  roomMessage,
  onDestination,
}: {
  editor?: ReactNode
  tool?: TileTool
  scene: SceneData
  roomMessage?: string
  onDestination?: (token: SceneToken, cell: SceneToken['cell']) => void
}) {
  const reducedMotion = useReducedMotion()
  const cameraApi = useRef<CameraApi>(null)
  const [view, setView] = useState<'top-down' | 'isometric' | null>(null)
  const [hover, setHover] = useState<GameplayHit | null>(null)
  const [selectedCell, setSelectedCell] = useState<GameplayHit['cell'] | null>(null)
  const [selectedTokenId, setSelectedTokenId] = useState<string | null>(null)
  useEffect(() => {
    if (scene.mode === 'template') {
      setSelectedCell(null)
      setHover(null)
    }
  }, [scene])
  const selectedToken = scene.tokens.find((token) => token.id === selectedTokenId) ?? null
  const onPick = useCallback((hit: GameplayHit | null) => {
    if (tool) {
      tool.onPick(hit?.cell ?? null, hit?.doorId)
      return
    }
    if (hit?.tokenId) {
      const next = selectionFromPick(scene.tokens, hit)
      setSelectedCell(next.cell)
      setSelectedTokenId(next.tokenId)
      return
    }
    if (hit && selectedToken && onDestination) {
      onDestination(selectedToken, hit.cell)
      return
    }
    const next = selectionFromPick(scene.tokens, hit)
    setSelectedCell(next.cell)
    setSelectedTokenId(next.tokenId)
  }, [onDestination, scene.tokens, selectedToken, tool])
  const onHover = useCallback((hit: GameplayHit | null, moved: boolean) => {
    if (tool) tool.onHover(hit?.doorId ? null : hit?.cell ?? null, moved)
    else setHover(hit)
  }, [tool])
  useEffect(() => {
    if (!selectedToken) return
    setSelectedCell(selectedToken.cell)
  }, [selectedToken])
  const runCommand = (command: CameraCommand) => cameraApi.current?.apply(command)
  const topDown = view === 'top-down'
  const pose = defaultPose(scene.mapSize)
  const offset = cameraOffset(pose.polar, pose.yaw, CAMERA_DISTANCE)
  const statusTokens = scene.tokens.map((token) => ({ id: token.id, name: token.name, team: token.role }))
  return (
    <section className="battlefield" aria-label="3D battlefield">
      <div className="scene-toolbar">
        <span>{scene.title}</span>
        <fieldset disabled={!view} className="toolbar-actions" aria-label="Camera controls">
          <button type="button" onClick={() => runCommand({ type: 'rotate', direction: -1 })}>Rotate camera clockwise</button>
          <button type="button" onClick={() => runCommand({ type: 'rotate', direction: 1 })}>Rotate camera counterclockwise</button>
          <button type="button" onClick={() => runCommand({ type: 'toggle-pitch' })}>{topDown ? 'Isometric view' : 'Top-down view'}</button>
          <button type="button" onClick={() => runCommand({ type: 'reset' })}>Reset camera</button>
        </fieldset>
      </div>
      <SceneErrorBoundary>
        <div
          className="canvas-wrap"
          tabIndex={0}
          role="application"
          aria-label={(tool?.label ?? (editor ? 'Floor editor. Arrows move, Enter applies, brackets change level, F rotates and Escape cancels.' : 'Tactical map. Arrow keys pan.')) + ' Plus and minus zoom, Q and E rotate by 90 degrees, T toggles top-down, R resets the camera.' + (onDestination ? ' Shift and an arrow key moves the selected controllable token.' : '')}
          onPointerDown={(event) => event.currentTarget.focus({ preventScroll: true })}
          onKeyDown={(event) => {
            if (tool?.onKey(event)) {
              event.preventDefault()
              return
            }
            if (editor && event.key.startsWith('Arrow')) return
            if (event.shiftKey && selectedToken && onDestination) {
              const step = event.key === 'ArrowRight' ? { x: 1, y: 0 }
                : event.key === 'ArrowLeft' ? { x: -1, y: 0 }
                  : event.key === 'ArrowUp' ? { x: 0, y: -1 }
                    : event.key === 'ArrowDown' ? { x: 0, y: 1 }
                      : null
              if (step) {
                event.preventDefault()
                onDestination(selectedToken, {
                  x: selectedToken.cell.x + step.x,
                  y: selectedToken.cell.y + step.y,
                  z: selectedToken.cell.z,
                })
                return
              }
            }
            if (applyCameraKey(cameraApi.current, event.key)) event.preventDefault()
          }}
        >
          <Canvas
            orthographic
            frameloop="demand"
            camera={{
              position: [pose.target[0] + offset[0], pose.target[1] + offset[1], pose.target[2] + offset[2]],
              zoom: pose.zoom,
              near: 0.1,
              far: 400,
            }}
            dpr={[1, 1.5]}
            fallback={<p className="canvas-fallback">WebGL is unavailable on this device.</p>}
          >
            <BattlefieldScene
              editor={editor}
              tool={tool}
              scene={scene}
              apiRef={cameraApi}
              reducedMotion={reducedMotion}
              hoverCell={tool ? null : hover?.cell ?? null}
              selectedCell={tool ? null : selectedCell}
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
        {!editor && !tool && <span>{hoverStatus(hover?.cell ?? null)}</span>}
        {!editor && !tool && <span role="status" aria-label="Selection">{selectionStatus({ cell: selectedCell, tokenId: selectedTokenId }, statusTokens)}</span>}
        <span className="mock-note">{tool?.hint ?? (editor ? 'Arrows move · Enter applies · Esc cancels' : scene.notice)}</span>
        {scene.mode === 'live' ? <span>{scene.blocked.length} blocked cells</span> : null}
        {roomMessage ? <span role="status" aria-label="Room status">{roomMessage}</span> : null}
      </p>
      {!tool && scene.tokens.length > 0 && <ul className="token-roster" aria-label={scene.mode === 'preview' ? 'Mock tokens' : 'Room tokens'}>
        {scene.tokens.map((token) => (
          <li key={token.id}>
            <button
              type="button"
              aria-pressed={selectedTokenId === token.id}
              data-cell={`${token.cell.x},${token.cell.y},${token.cell.z}`}
              onClick={() => {
                setSelectedCell(token.cell)
                setSelectedTokenId(token.id)
              }}
            >
              {rosterLabel(token)}
            </button>
          </li>
        ))}
      </ul>}
      <p className="scene-caption">{editor ? 'Space + drag pans' : 'Left-drag pans'} · Right-drag orbits · Scroll zooms{!editor && ' · Click a tile'}{!tool && scene.tokens.length > 0 && ' or token'}{onDestination && ' · Shift+arrows move the selected controllable token'} · 1 square = 5 feet</p>
    </section>
  )
}

export function Battlefield() {
  const scene = useMemo(() => previewScene(), [])
  return <BattlefieldView scene={scene} />
}

export function LiveBattlefield() {
  const { sendMove } = useRoomSocket()
  const map = useRoomStore((state) => state.map)
  const tokens = useRoomStore((state) => state.tokens)
  const revision = useRoomStore((state) => state.revision)
  const message = useRoomStore((state) => state.message)
  const sceneResult = useMemo(() => {
    if (!map) return { scene: null, error: null }
    try {
      return { scene: liveScene(map, tokens), error: null }
    } catch (error) {
      return { scene: null, error: error instanceof Error ? error.message : 'The room snapshot could not be rendered.' }
    }
  }, [map, tokens])
  const scene = sceneResult.scene
  const onDestination = useCallback((token: SceneToken, cell: SceneToken['cell']) => {
    const state = useRoomStore.getState()
    if (state.connection !== 'open' || state.awaitingSnapshot || state.revision === null) {
      state.setMessage('Moves are paused until the room snapshot is current.')
      return
    }
    if (state.pendingRequestId) {
      state.setMessage('Move pending.')
      return
    }
    if (!token.controllable) {
      state.setMessage('That token cannot be moved.')
      return
    }
    const requestId = crypto.randomUUID()
    if (!sendMove(token.id, cell, state.revision, requestId)) {
      state.setMessage('Room disconnected. Waiting to reconnect.')
      return
    }
    state.setPending(requestId)
  }, [sendMove])
  if (sceneResult.error) {
    return <p role="alert">{sceneResult.error}</p>
  }
  if (!scene || revision === null) {
    return <p role="status">{message}</p>
  }
  return <BattlefieldView scene={scene} roomMessage={message} onDestination={onDestination} />
}

for (const assetId of mockAssetIds()) useGLTF.preload(starterAssetUrl(assetId))

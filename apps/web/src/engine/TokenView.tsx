import { useGLTF } from '@react-three/drei'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Vector3, type Group } from 'three'
import type { SceneToken } from './sceneData'
import { spaceCenter } from './coordinates'
import { starterAssetUrl } from './starterAssets'
import { SceneLabel } from './SceneLabel'
import { TRAVEL_SPEED, advance } from './travel'

const TEAM_COLOR = {
  ally: '#62a8df',
  enemy: '#cd635e',
} as const

export function TokenView({
  token,
  selected,
  reducedMotion,
}: {
  token: SceneToken
  selected: boolean
  reducedMotion: boolean
}) {
  const gltf = useGLTF(starterAssetUrl(token.assetId))
  const model = useMemo(() => gltf.scene.clone(true), [gltf.scene])
  const group = useRef<Group>(null)
  const invalidate = useThree((state) => state.invalidate)
  const { route, hidden = false, size = 1 } = token
  const [x, y, z] = spaceCenter(token.cell, size)
  // A route already present at mount has been walked. Showing a floor again must not replay it.
  const walked = useRef(route)
  const waiting = useRef<Vector3[]>([])
  const placed = useRef(false)
  const setGroup = (node: Group | null) => {
    group.current = node
    if (!node || placed.current) return
    node.position.set(x, y, z)
    placed.current = true
  }
  useLayoutEffect(() => {
    if (route === walked.current) return
    walked.current = route
    // A second confirmed walk continues after the first.
    if (route?.length) waiting.current.push(...route.map(cell => new Vector3(...spaceCenter(cell, size))))
    else waiting.current = []
  }, [route, size])
  // `cell` is the destination, so a walking token must not answer for it. Pointers reach the floor below instead.
  const tag = () => {
    if (!group.current) return
    group.current.userData = hidden || waiting.current.length
      ? { gameplay: 'ignore' }
      : { gameplay: 'token', tokenId: token.id, cell: token.cell, size }
  }
  useLayoutEffect(tag)
  useEffect(() => {
    invalidate()
  }, [invalidate, hidden, route, size, token.cell.x, token.cell.y, token.cell.z])
  useFrame((_, elapsed) => {
    const node = group.current
    if (!node) return
    // Frames run on demand, so the first one after a pause reports the whole pause.
    const delta = Math.min(elapsed, 1 / 20)
    if (reducedMotion && waiting.current.length) {
      waiting.current = []
      tag()
    }
    const walking = waiting.current.length > 0
    if (node.visible !== (walking || !hidden)) {
      node.visible = walking || !hidden
      invalidate()
    }
    if (walking) {
      advance(node.position, waiting.current, TRAVEL_SPEED * delta)
      tag()
      invalidate()
      return
    }
    const target = new Vector3(x, y, z)
    if (reducedMotion || route || node.position.distanceTo(target) < 0.01) {
      if (!node.position.equals(target)) {
        node.position.copy(target)
        // The label may already have been placed this frame, so draw it again at the new spot.
        invalidate()
      }
      return
    }
    node.position.lerp(target, 1 - Math.exp(-delta * 10))
    invalidate()
  })
  return (
    <group
      ref={setGroup}
      rotation={[0, token.facingYaw, 0]}
    >
      <group scale={size}>
        <primitive object={model} />
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.34, 0.4, 28]} />
          <meshBasicMaterial color={TEAM_COLOR[token.team]} />
        </mesh>
      </group>
      {selected ? (
        <mesh position={[0, 0.045, 0]} rotation={[-Math.PI / 2, 0, 0]} userData={{ gameplay: 'ignore' }}>
          <ringGeometry args={[0.42, 0.48, 4]} />
          <meshBasicMaterial color="#d6b77a" />
        </mesh>
      ) : null}
      <SceneLabel text={token.name} token={token} group={group} />
    </group>
  )
}

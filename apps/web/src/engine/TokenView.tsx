import { useGLTF } from '@react-three/drei'
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Vector3, type Group } from 'three'
import type { SceneToken } from './sceneData'
import { cellCenter } from './coordinates'
import { starterAssetUrl } from './starterAssets'
import { SceneLabel } from './SceneLabel'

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
  const [x, y, z] = cellCenter(token.cell)
  const placed = useRef(false)
  const setGroup = (node: Group | null) => {
    group.current = node
    if (!node || placed.current) return
    node.position.set(x, y, z)
    placed.current = true
  }
  useEffect(() => {
    invalidate()
  }, [invalidate, token.cell.x, token.cell.y, token.cell.z])
  useFrame((_, delta) => {
    const node = group.current
    if (!node) return
    const target = new Vector3(x, y, z)
    if (reducedMotion || node.position.distanceTo(target) < 0.01) {
      if (!node.position.equals(target)) node.position.copy(target)
      return
    }
    node.position.lerp(target, 1 - Math.exp(-delta * 10))
    invalidate()
  })
  return (
    <group
      ref={setGroup}
      rotation={[0, token.facingYaw, 0]}
      userData={{ gameplay: 'token', tokenId: token.id, cell: token.cell }}
    >
      <primitive object={model} />
      <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.34, 0.4, 28]} />
        <meshBasicMaterial color={TEAM_COLOR[token.team]} />
      </mesh>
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

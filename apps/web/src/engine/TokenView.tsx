import { useGLTF } from '@react-three/drei'
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Vector3, type Group } from 'three'
import type { SceneToken } from './sceneData'
import { cellCenter } from './coordinates'
import { starterAssetUrl } from './starterAssets'

const TEAM_COLOR = {
  ally: '#62a8df',
  enemy: '#cd635e',
} as const

function TokenLabel({ token, group }: { token: SceneToken; group: RefObject<Group | null> }) {
  const canvas = useThree((state) => state.gl.domElement)
  const label = useRef<HTMLSpanElement | null>(null)
  const point = useMemo(() => new Vector3(), [])
  useLayoutEffect(() => {
    const element = document.createElement('span')
    element.className = 'token-label'
    element.setAttribute('aria-hidden', 'true')
    element.dataset.tokenId = token.id
    element.dataset.cell = `${token.cell.x},${token.cell.y},${token.cell.z}`
    element.textContent = token.name
    canvas.parentElement?.appendChild(element)
    label.current = element
    return () => {
      element.remove()
      label.current = null
    }
  }, [canvas, token.cell.x, token.cell.y, token.cell.z, token.id, token.name])
  useFrame(({ camera, size }) => {
    const element = label.current
    const node = group.current
    if (!element || !node) return
    camera.updateMatrixWorld()
    point.copy(node.position).project(camera)
    const left = Math.round((point.x + 1) * size.width / 2)
    const top = Math.round((1 - point.y) * size.height / 2 - camera.zoom * 0.5 - 3)
    const transform = `translate(${left}px, ${top}px) translate(-50%, -100%)`
    if (element.style.transform !== transform) element.style.transform = transform
  })
  return null
}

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
      <TokenLabel token={token} group={group} />
    </group>
  )
}

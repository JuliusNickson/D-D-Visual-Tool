import { useGLTF } from '@react-three/drei'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Vector3 } from 'three'
import type { MockToken } from './mockBattlefield'
import { cellCenter } from './coordinates'
import { starterAssetUrl } from './starterAssets'

const TEAM_COLOR = {
  ally: '#62a8df',
  enemy: '#cd635e',
} as const

// Keep labels above the piece even when the camera looks straight down.
// Each label lives exactly as long as its mounted token, including in StrictMode.
function TokenLabel({ token }: { token: MockToken }) {
  const canvas = useThree((state) => state.gl.domElement)
  const label = useRef<HTMLSpanElement | null>(null)
  const point = useMemo(() => new Vector3(), [])
  useLayoutEffect(() => {
    const element = document.createElement('span')
    element.className = 'token-label'
    element.setAttribute('aria-hidden', 'true')
    element.textContent = token.name
    canvas.parentElement?.appendChild(element)
    label.current = element
    return () => {
      element.remove()
      label.current = null
    }
  }, [canvas, token.name])
  useFrame(({ camera, size }) => {
    const element = label.current
    if (!element) return
    camera.updateMatrixWorld()
    point.set(...cellCenter(token.cell)).project(camera)
    const left = Math.round((point.x + 1) * size.width / 2)
    const top = Math.round((1 - point.y) * size.height / 2 - camera.zoom * 0.5 - 3)
    const transform = `translate(${left}px, ${top}px) translate(-50%, -100%)`
    if (element.style.transform !== transform) element.style.transform = transform
  })
  return null
}

export function TokenView({ token, selected }: { token: MockToken; selected: boolean }) {
  const gltf = useGLTF(starterAssetUrl(token.assetId))
  const model = useMemo(() => gltf.scene.clone(true), [gltf.scene])
  const [x, y, z] = cellCenter(token.cell)
  return (
    <group
      position={[x, y, z]}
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
      <TokenLabel token={token} />
    </group>
  )
}

import { Html, useGLTF } from '@react-three/drei'
import { useMemo } from 'react'
import type { MockToken } from './mockBattlefield'
import { cellCenter } from './coordinates'
import { starterAssetUrl } from './starterAssets'

const TEAM_COLOR = {
  ally: '#62a8df',
  enemy: '#cd635e',
} as const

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
      <Html position={[0, 0.9, 0]} center style={{ pointerEvents: 'none' }} zIndexRange={[2, 0]}>
        <span aria-hidden className="token-label">
          {token.name}
        </span>
      </Html>
    </group>
  )
}

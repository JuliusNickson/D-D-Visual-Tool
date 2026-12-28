import { cellCenter, type GridCell } from './coordinates'

export function TileHighlight({ cell, tone }: { cell: GridCell; tone: 'hover' | 'selected' }) {
  const [x, y, z] = cellCenter(cell)
  const hover = tone === 'hover'
  return (
    <mesh
      position={[x, y + (hover ? 0.04 : 0.055), z]}
      rotation={[-Math.PI / 2, 0, 0]}
      userData={{ gameplay: 'ignore' }}
    >
      <ringGeometry args={hover ? [0.36, 0.46, 4] : [0.28, 0.48, 4]} />
      <meshBasicMaterial color={hover ? '#d6b77a' : '#5dbb91'} transparent opacity={0.95} depthWrite={false} />
    </mesh>
  )
}

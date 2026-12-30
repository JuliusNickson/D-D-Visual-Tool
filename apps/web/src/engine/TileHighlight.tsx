import { cellOutline, spaceCenter, type GridCell } from './coordinates'

export function TileHighlight({ cell, tone, size = 1 }: { cell: GridCell; tone: 'hover' | 'selected'; size?: number }) {
  const [x, y, z] = spaceCenter(cell, size)
  const hover = tone === 'hover'
  return (
    <mesh
      position={[x, y + 0.002, z]}
      rotation={[-Math.PI / 2, 0, 0]}
      userData={{ gameplay: 'ignore' }}
    >
      <ringGeometry args={cellOutline(tone, size)} />
      <meshBasicMaterial color={hover ? '#d6b77a' : '#5dbb91'} transparent opacity={0.95} depthWrite={false} />
    </mesh>
  )
}

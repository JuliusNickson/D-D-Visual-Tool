import { useGLTF } from '@react-three/drei'
import { useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { GridCell, Placement } from './coordinates'

type Part = {
  geometry: THREE.BufferGeometry
  material: THREE.Material
  matrix: THREE.Matrix4
}

// The starter floor has four pavers per cell. Tint all four together so the
// checkerboard follows logical coordinates, even across holes and layers.
function paverTints(material: THREE.Material) {
  if (!(material instanceof THREE.MeshStandardMaterial) ||
      !['Muted stone', 'Stone highlight'].includes(material.name)) return null
  const base = material.color
  return ['#747c79', '#a0aaa0'].map(hex => {
    const tint = new THREE.Color(hex)
    return tint.setRGB(tint.r / base.r, tint.g / base.g, tint.b / base.b)
  })
}

function partsFromScene(scene: THREE.Object3D): Part[] {
  scene.updateMatrixWorld(true)
  const parts: Part[] = []
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || !mesh.geometry) return
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    if (!material) return
    parts.push({
      geometry: mesh.geometry,
      material,
      matrix: mesh.matrixWorld.clone(),
    })
  })
  return parts
}

function InstancePart({
  part,
  placements,
  userData,
  surfaces,
}: {
  part: Part
  placements: readonly Placement[]
  userData: Record<string, unknown>
  surfaces?: readonly GridCell[]
}) {
  const ref = useRef<THREE.InstancedMesh>(null)
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const placementMatrix = new THREE.Matrix4()
    const position = new THREE.Vector3()
    const quaternion = new THREE.Quaternion()
    const scale = new THREE.Vector3(1, 1, 1)
    const finalMatrix = new THREE.Matrix4()
    const up = new THREE.Vector3(0, 1, 0)
    const tints = surfaces && paverTints(part.material)
    placements.forEach((placement, index) => {
      const cell = surfaces?.[index]
      if (cell && tints) mesh.setColorAt(index, tints[(cell.x + cell.y) & 1])
      position.set(placement.position[0], placement.position[1], placement.position[2])
      quaternion.setFromAxisAngle(up, placement.rotationY)
      placementMatrix.compose(position, quaternion, scale)
      finalMatrix.multiplyMatrices(placementMatrix, part.matrix)
      mesh.setMatrixAt(index, finalMatrix)
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [part, placements, surfaces])
  return (
    <instancedMesh
      ref={ref}
      args={[part.geometry, part.material, placements.length]}
      userData={userData}
      frustumCulled
    />
  )
}

export function InstancedAsset({
  url,
  placements,
  surfaces,
}: {
  url: string
  placements: readonly Placement[]
  surfaces?: readonly GridCell[]
}) {
  const gltf = useGLTF(url)
  const parts = useMemo(() => partsFromScene(gltf.scene), [gltf.scene])
  const userData = useMemo(
    () => (surfaces ? { gameplay: 'surface', surfaces } : {}),
    [surfaces],
  )
  if (placements.length === 0 || parts.length === 0) return null
  return (
    <group>
      {parts.map((part, partIndex) => (
        <InstancePart key={partIndex} part={part} placements={placements} userData={userData} surfaces={surfaces} />
      ))}
    </group>
  )
}

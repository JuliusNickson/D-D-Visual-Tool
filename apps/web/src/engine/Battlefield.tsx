import { Suspense, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'

export function Battlefield() {
  const [sceneKey, setSceneKey] = useState(0)
  const [topDown, setTopDown] = useState(false)
  return (
    <section className="battlefield" aria-label="3D battlefield">
      <div className="scene-toolbar">
        <span>20 × 20 LOCAL PREVIEW</span>
        <div className="toolbar-actions">
          <button onClick={() => { setTopDown(!topDown); setSceneKey(sceneKey + 1) }}>{topDown ? 'Isometric view' : 'Top-down view'}</button>
          <button onClick={() => { setTopDown(false); setSceneKey(sceneKey + 1) }}>Reset camera</button>
        </div>
      </div>
      <div className="canvas-wrap">
        <Canvas key={sceneKey} orthographic camera={{ position: topDown ? [10, 32, 10.01] : [27, 24, 27], zoom: 25, near: 0.1, far: 200 }} dpr={[1, 1.5]} fallback={<p className="canvas-fallback">WebGL is unavailable on this device.</p>}>
          <color attach="background" args={['#1b2220']} />
          <ambientLight intensity={1.5} />
          <directionalLight position={[12, 18, -8]} intensity={2.1} />
          <Suspense fallback={null}>
            <mesh position={[10, -0.11, 10]}>
              <boxGeometry args={[20, 0.2, 20]} />
              <meshStandardMaterial color="#59675c" roughness={0.95} />
            </mesh>
            <gridHelper args={[20, 20, '#a4b2a0', '#859283']} position={[10, 0.005, 10]} />
            <OrbitControls makeDefault target={[10, 0, 10]} enableDamping minZoom={12} maxZoom={65} minPolarAngle={0} maxPolarAngle={Math.PI / 2.15} />
          </Suspense>
        </Canvas>
      </div>
      <p className="scene-caption">Drag to orbit · Right-drag to pan · Scroll to zoom · 1 square = 5 feet</p>
    </section>
  )
}

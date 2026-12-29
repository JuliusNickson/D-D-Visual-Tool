import { MapControls } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useCallback, useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react'
import type { MapControls as MapControlsImpl } from 'three-stdlib'
import * as THREE from 'three'
import {
  CAMERA_DISTANCE,
  MAX_ZOOM,
  MIN_ZOOM,
  TOP_POLAR,
  cameraOffset,
  defaultPose,
  panTarget,
  pitchToggle,
  rotateYaw,
  viewName,
  type CameraCommand,
  type CameraPose,
} from './cameraPose'

export type CameraApi = {
  apply: (command: CameraCommand) => void
}

function withImmediateUpdate(controls: MapControlsImpl, change: () => void) {
  const damping = controls.enableDamping
  controls.enableDamping = false
  controls.update()
  change()
  controls.update()
  controls.enableDamping = damping
}

function writePose(controls: MapControlsImpl, pose: CameraPose) {
  const camera = controls.object as THREE.OrthographicCamera
  const [offsetX, offsetY, offsetZ] = cameraOffset(pose.polar, pose.yaw, CAMERA_DISTANCE)
  camera.position.set(pose.target[0] + offsetX, pose.target[1] + offsetY, pose.target[2] + offsetZ)
  controls.target.set(pose.target[0], pose.target[1], pose.target[2])
  camera.zoom = THREE.MathUtils.clamp(pose.zoom, controls.minZoom, controls.maxZoom)
  camera.updateProjectionMatrix()
  camera.lookAt(pose.target[0], pose.target[1], pose.target[2])
  controls.update()
}

export function TacticalCamera({
  apiRef,
  mapSize,
  templateHeight,
  level = 0,
  reducedMotion,
  onViewChange,
}: {
  apiRef: Ref<CameraApi>
  mapSize: number
  templateHeight?: number
  level?: number
  reducedMotion: boolean
  onViewChange: (view: 'top-down' | 'isometric') => void
}) {
  const controlsRef = useRef<MapControlsImpl>(null)
  const isoYaw = useRef(defaultPose(mapSize).yaw)
  const { camera, invalidate, size } = useThree()
  const fitZoom = templateHeight === undefined ? undefined : Math.min(
    size.width / (Math.max(mapSize, templateHeight, (mapSize + templateHeight) / Math.SQRT2) + 1),
    size.height / (Math.max(mapSize, templateHeight) + 2),
  )
  const home = useCallback(() => {
    const pose = defaultPose(mapSize)
    if (templateHeight !== undefined && fitZoom !== undefined) {
      pose.target[2] = templateHeight / 2
      pose.zoom = fitZoom
    }
    return pose
  }, [mapSize, templateHeight, fitZoom])
  const publish = useCallback(() => {
    const controls = controlsRef.current
    if (!controls) return
    onViewChange(viewName(controls.getPolarAngle()))
  }, [onViewChange])

  useLayoutEffect(() => {
    const controls = controlsRef.current
    if (!controls) return
    writePose(controls, home())
    publish()
  }, [home, publish])

  // Shift both ends of the view together. Layer changes must preserve orbit, pan and zoom.
  useLayoutEffect(() => {
    const controls = controlsRef.current
    if (!controls) return
    controls.object.position.y += level - controls.target.y
    controls.target.y = level
    controls.update()
    invalidate()
  }, [level, home, invalidate])

  useImperativeHandle(apiRef, () => ({
    apply(command: CameraCommand) {
      const controls = controlsRef.current
      if (!controls) return
      const ortho = controls.object as THREE.OrthographicCamera
      withImmediateUpdate(controls, () => {
        if (command.type === 'reset') {
          const pose = home()
          pose.target[1] = level
          isoYaw.current = pose.yaw
          writePose(controls, pose)
        } else if (command.type === 'rotate') {
          controls.setAzimuthalAngle(rotateYaw(controls.getAzimuthalAngle(), command.direction))
        } else if (command.type === 'toggle-pitch') {
          const next = pitchToggle(controls.getPolarAngle(), controls.getAzimuthalAngle(), isoYaw.current)
          isoYaw.current = next.savedIsoYaw
          controls.setAzimuthalAngle(next.yaw)
          controls.setPolarAngle(next.polar)
        } else if (command.type === 'zoom') {
          ortho.zoom = THREE.MathUtils.clamp(ortho.zoom * command.factor, controls.minZoom, MAX_ZOOM)
          ortho.updateProjectionMatrix()
        } else {
          const next = panTarget(
            [controls.target.x, controls.target.y, controls.target.z],
            controls.getAzimuthalAngle(),
            ortho.zoom,
            command.dx,
            command.dy,
          )
          const dx = next[0] - controls.target.x
          const dy = next[1] - controls.target.y
          const dz = next[2] - controls.target.z
          controls.target.x += dx
          controls.target.y += dy
          controls.target.z += dz
          controls.object.position.x += dx
          controls.object.position.y += dy
          controls.object.position.z += dz
        }
      })
      invalidate()
      publish()
    },
  }), [invalidate, home, publish, level])

  return (
    <MapControls
      ref={controlsRef}
      makeDefault
      camera={camera}
      enableDamping={!reducedMotion}
      minZoom={Math.min(MIN_ZOOM, fitZoom || MIN_ZOOM)}
      maxZoom={MAX_ZOOM}
      minPolarAngle={TOP_POLAR}
      maxPolarAngle={Math.PI / 2.15}
      onEnd={publish}
    />
  )
}

export const MIN_ZOOM = 12
export const MAX_ZOOM = 70
export const YAW_STEP = Math.PI / 2
export const ISO_POLAR = Math.PI / 4
export const TOP_POLAR = 0.001
export const CAMERA_DISTANCE = 40

export type CameraPose = {
  target: [number, number, number]
  yaw: number
  polar: number
  zoom: number
}

export type CameraCommand =
  | { type: 'rotate'; direction: -1 | 1 }
  | { type: 'pan'; dx: number; dy: number }
  | { type: 'zoom'; factor: number }
  | { type: 'toggle-pitch' }
  | { type: 'reset' }

export function defaultPose(mapSize: number): CameraPose {
  return {
    target: [mapSize / 2, 0, mapSize / 2],
    yaw: Math.PI / 4,
    polar: ISO_POLAR,
    zoom: 25,
  }
}

export function normalizeAngle(yaw: number): number {
  if (!Number.isFinite(yaw)) return 0
  return Math.atan2(Math.sin(yaw), Math.cos(yaw))
}

/** Positive direction turns counterclockwise about the target when viewed from above. */
export function rotateYaw(yaw: number, direction: -1 | 1): number {
  return normalizeAngle(yaw + direction * YAW_STEP)
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MIN_ZOOM
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
}

export function isTopDown(polar: number): boolean {
  return polar < 0.2
}

export function viewName(polar: number): 'top-down' | 'isometric' {
  return isTopDown(polar) ? 'top-down' : 'isometric'
}

/** Top-down uses yaw 0 so cell edges stay parallel to the screen. The isometric yaw is restored afterward. */
export function pitchToggle(polar: number, yaw: number, savedIsoYaw: number): { polar: number; yaw: number; savedIsoYaw: number } {
  if (isTopDown(polar)) return { polar: ISO_POLAR, yaw: savedIsoYaw, savedIsoYaw }
  return { polar: TOP_POLAR, yaw: 0, savedIsoYaw: yaw }
}

/** Camera position minus target. Yaw 0 places the camera on +Z, looking toward -Z. */
export function cameraOffset(polar: number, yaw: number, distance: number): [number, number, number] {
  const horizontal = distance * Math.sin(polar)
  return [horizontal * Math.sin(yaw), distance * Math.cos(polar), horizontal * Math.cos(yaw)]
}

/**
 * Grab-pan on the ground plane. dx/dy are CSS pixels (y grows downward).
 * Target elevation is unchanged, so camera yaw does not retarget a selected cell.
 */
export function panTarget(
  target: [number, number, number],
  yaw: number,
  zoom: number,
  dxPixels: number,
  dyPixels: number,
): [number, number, number] {
  const scale = 1 / clampZoom(zoom)
  const rightX = Math.cos(yaw)
  const rightZ = -Math.sin(yaw)
  const lookX = -Math.sin(yaw)
  const lookZ = -Math.cos(yaw)
  return [
    target[0] - rightX * dxPixels * scale - lookX * dyPixels * scale,
    target[1],
    target[2] - rightZ * dxPixels * scale - lookZ * dyPixels * scale,
  ]
}

export function commandFromKey(key: string): CameraCommand | null {
  switch (key) {
    case 'q':
    case 'Q':
      return { type: 'rotate', direction: -1 }
    case 'e':
    case 'E':
      return { type: 'rotate', direction: 1 }
    case 'ArrowLeft':
      return { type: 'pan', dx: -48, dy: 0 }
    case 'ArrowRight':
      return { type: 'pan', dx: 48, dy: 0 }
    case 'ArrowUp':
      return { type: 'pan', dx: 0, dy: -48 }
    case 'ArrowDown':
      return { type: 'pan', dx: 0, dy: 48 }
    case '+':
    case '=':
      return { type: 'zoom', factor: 1.12 }
    case '-':
    case '_':
      return { type: 'zoom', factor: 1 / 1.12 }
    case 't':
    case 'T':
      return { type: 'toggle-pitch' }
    case 'r':
    case 'R':
    case 'Home':
      return { type: 'reset' }
    default:
      return null
  }
}

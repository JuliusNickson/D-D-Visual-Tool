import { describe, expect, it } from 'vitest'
import {
  CAMERA_DISTANCE,
  ISO_POLAR,
  MAX_ZOOM,
  MIN_ZOOM,
  cameraOffset,
  clampZoom,
  commandFromKey,
  defaultPose,
  panTarget,
  rotateYaw,
  pitchToggle,
  viewName,
} from './cameraPose'

describe('orthographic camera pose', () => {
  it('frames the map center from the northeast isometric angle', () => {
    expect(defaultPose(20)).toEqual({
      target: [10, 0, 10],
      yaw: Math.PI / 4,
      polar: ISO_POLAR,
      zoom: 25,
    })
  })

  it('rotates in exact quarter turns and returns after a full circle', () => {
    let yaw = Math.PI / 4
    for (let step = 0; step < 4; step += 1) yaw = rotateYaw(yaw, 1)
    expect(yaw).toBeCloseTo(Math.PI / 4)
    expect(rotateYaw(Math.PI / 4, 1)).toBeCloseTo((3 * Math.PI) / 4)
    expect(rotateYaw(0, -1)).toBeCloseTo(-Math.PI / 2)
  })

  it('clamps zoom to the tactical range', () => {
    expect(clampZoom(1)).toBe(MIN_ZOOM)
    expect(clampZoom(500)).toBe(MAX_ZOOM)
    expect(clampZoom(Number.NaN)).toBe(MIN_ZOOM)
  })

  it('puts a top-down camera above the target', () => {
    const [x, y, z] = cameraOffset(0, Math.PI / 4, CAMERA_DISTANCE)
    expect(x).toBeCloseTo(0)
    expect(z).toBeCloseTo(0)
    expect(y).toBeCloseTo(CAMERA_DISTANCE)
    expect(viewName(0.001)).toBe('top-down')
    expect(viewName(ISO_POLAR)).toBe('isometric')
  })

  it('aligns top-down to the screen and restores the isometric yaw', () => {
    const top = pitchToggle(ISO_POLAR, Math.PI / 4, Math.PI / 4)
    expect(top.polar).toBeCloseTo(0.001)
    expect(top.yaw).toBe(0)
    const back = pitchToggle(top.polar, top.yaw, top.savedIsoYaw)
    expect(back.polar).toBeCloseTo(ISO_POLAR)
    expect(back.yaw).toBeCloseTo(Math.PI / 4)
  })

  it('pans on the ground plane without changing elevation', () => {
    const next = panTarget([10, 2, 10], 0, 20, 20, 0)
    expect(next[0]).toBeCloseTo(9)
    expect(next[1]).toBe(2)
    expect(next[2]).toBeCloseTo(10)
    const down = panTarget([10, 2, 10], 0, 20, 0, 20)
    expect(down[2]).toBeCloseTo(11)
    expect(down[1]).toBe(2)
  })

  it('maps keyboard controls to quarter turns, pan, zoom, pitch, and reset', () => {
    expect(commandFromKey('q')).toEqual({ type: 'rotate', direction: -1 })
    expect(commandFromKey('E')).toEqual({ type: 'rotate', direction: 1 })
    expect(commandFromKey('ArrowUp')).toEqual({ type: 'pan', dx: 0, dy: -48 })
    expect(commandFromKey('+')?.type).toBe('zoom')
    expect(commandFromKey('t')).toEqual({ type: 'toggle-pitch' })
    expect(commandFromKey('Home')).toEqual({ type: 'reset' })
    expect(commandFromKey('Tab')).toBeNull()
  })
})

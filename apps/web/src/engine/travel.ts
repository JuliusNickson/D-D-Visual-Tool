import type { Vector3 } from 'three'

/** Cells per second. A 30 ft walk takes about a second. */
export const TRAVEL_SPEED = 7

/** Moves `position` along the waiting points by `distance`, removing each point as it is reached. */
export function advance(position: Vector3, points: Vector3[], distance: number) {
  for (let next = points[0]; next; next = points[0]) {
    const gap = position.distanceTo(next)
    if (gap > distance) {
      position.lerp(next, distance / gap)
      return
    }
    position.copy(next)
    points.shift()
    distance -= gap
  }
}

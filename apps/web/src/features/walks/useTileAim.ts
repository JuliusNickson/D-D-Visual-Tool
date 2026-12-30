import { useState, type KeyboardEvent } from 'react'
import type { MapCell, MapData } from '../../../../../shared/protocol'
import { inside } from '../maps/floors'

const steps: Record<string, [number, number]> = {
  ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
}

export const levelsOf = (map: MapData) => [...new Set(map.surfaces.map(s => s.z))].sort((a, b) => a - b)

/** The tile under the pointer or keyboard cursor, whichever moved last, and the visible floor. */
export function useTileAim(map: MapData, levels: number[]) {
  const [level, setLevel] = useState<number | null>(null)
  const [hover, setHover] = useState<MapCell | null>(null)
  const [cursor, setCursor] = useState<MapCell | null>(null)
  const [byKey, setByKey] = useState(false)
  const aim = byKey ? cursor : hover
  return {
    level, aim,
    changeLevel(z: number | null) {
      setLevel(z)
      if (z !== null && cursor) setCursor({ ...cursor, z })
    },
    onHover(cell: MapCell | null, moved: boolean) {
      setHover(cell)
      if (moved && cell) setByKey(false)
    },
    byPointer: () => setByKey(false),
    /** Arrows move the cursor and brackets change floor. Returns true when the key was used. */
    steer(event: KeyboardEvent, start: MapCell) {
      // The floor picker may change levels before the first keyboard input.
      const origin = aim ?? cursor ?? start
      const from = level === null ? origin : { ...origin, z: level }
      const step = steps[event.key]
      if (step) {
        const next = { ...from, x: from.x + step[0], y: from.y + step[1] }
        setByKey(true)
        setCursor(inside(map, next) ? next : from)
        return true
      }
      if (event.key === '[' || event.key === ']') {
        const z = levels[levels.indexOf(from.z) + (event.key === ']' ? 1 : -1)] ?? from.z
        setByKey(true)
        setCursor({ ...from, z })
        setLevel(z)
        return true
      }
      return false
    },
  }
}

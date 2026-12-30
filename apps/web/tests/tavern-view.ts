import type { Locator } from '@playwright/test'
import { lanternTavern } from '../../../shared/lantern-tavern'
import { cameraOffset } from '../src/engine/cameraPose'
import { cellCenter, type GridCell } from '../src/engine/coordinates'

export const { width, height } = lanternTavern.mapData
export type View = { yaw: number; polar: number; level: number }
export type Spot = { x: number; y: number }

/** Independent orthographic projection from a logical cell to canvas pixels. */
export async function project(canvas: Locator, view: View, cell: GridCell, dx = 0, dy = 0): Promise<Spot> {
  const rect = await canvas.boundingBox()
  if (!rect) throw new Error('Missing map')
  const zoom = Math.min(
    rect.width / ((width + height) / Math.SQRT2 + 1),
    rect.height / (Math.max(width, height) + 2),
  )
  const [cx, cy, cz] = cellCenter(cell)
  const offset = [cx + dx - width / 2, cy - view.level, cz + dy - height / 2]
  const right = [Math.cos(view.yaw), 0, -Math.sin(view.yaw)]
  // Tilting the view direction back by a right angle gives screen up.
  const up = cameraOffset(view.polar - Math.PI / 2, view.yaw, 1)
  const dot = (axis: number[]) => axis.reduce((sum, value, i) => sum + value * offset[i], 0)
  return { x: rect.width / 2 + dot(right) * zoom, y: rect.height / 2 - dot(up) * zoom }
}

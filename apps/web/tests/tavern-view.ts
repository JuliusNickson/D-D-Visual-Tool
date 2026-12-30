import type { Locator, Page } from '@playwright/test'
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

/** Records every place the walker's label is drawn. The label follows the animated token.
 * Watching changes instead of polling keeps a busy machine from merging two steps into one. */
export async function watchWalker(page: Page, id = 'walker') {
  await page.evaluate(id => {
    const spots: { x: number; y: number }[] = []
    Object.assign(window, { walkerSpots: spots })
    const look = () => {
      const label = document.querySelector<HTMLElement>('.token-label[data-token-id="' + id + '"]')
      const at = label && label.style.visibility !== 'hidden' && /translate\((-?\d+)px, (-?\d+)px\)/.exec(label.style.transform)
      const last = spots.at(-1)
      if (at && (last?.x !== Number(at[1]) || last.y !== Number(at[2]))) spots.push({ x: Number(at[1]), y: Number(at[2]) })
    }
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] })
    look()
  }, id)
  return () => page.evaluate((): Spot[] => 'walkerSpots' in window ? window.walkerSpots as Spot[] : [])
}

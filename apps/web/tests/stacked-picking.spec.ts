import { expect, test, type Locator, type Page } from '@playwright/test'
import { lanternTavern } from '../../../shared/lantern-tavern'
import { ISO_POLAR, TOP_POLAR, cameraOffset, defaultPose, rotateYaw } from '../src/engine/cameraPose'
import { cellCenter, type GridCell } from '../src/engine/coordinates'

// Selection only names a surface. These checks make no claim about reachability.
const { width, height } = lanternTavern.mapData
const UPPER = { x: 8, y: 3, z: 2 }
const LOWER = { x: 8, y: 3, z: 0 }

type View = { yaw: number; polar: number; level: number }
type Spot = { x: number; y: number }

/** Independent orthographic projection from a logical cell to canvas pixels. */
async function project(canvas: Locator, view: View, cell: GridCell, dx = 0, dy = 0): Promise<Spot> {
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

async function openTavern(page: Page) {
  await page.goto('/maps')
  await expect(page.locator('.map-pin').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Top-down view' })).toBeEnabled()
  return page.locator('canvas')
}

const selection = (page: Page) => page.getByRole('status', { name: 'Selection' })
const turn = (page: Page) => page.getByRole('button', { name: 'Rotate camera counterclockwise' }).click()
const named = ({ x, y, z }: GridCell) => `tile ${x}, ${y}, elevation ${z}`

/** Green excess at the middle of each outline side, using the strongest pixel nearby. */
async function outlineStrength(page: Page, canvas: Locator, view: View, cell: GridCell) {
  const edge = 0.455
  const spots = await Promise.all([[edge, 0], [-edge, 0], [0, edge], [0, -edge]]
    .map(([dx, dy]) => project(canvas, view, cell, dx, dy)))
  // Name labels are HTML above the canvas and may cover a neighboring tile.
  const image = (await canvas.screenshot({ style: '.token-label { visibility: hidden }' })).toString('base64')
  return page.evaluate(async ({ image, spots }) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob())
    const copy = new OffscreenCanvas(bitmap.width, bitmap.height)
    const context = copy.getContext('2d')
    if (!context) throw new Error('Missing 2D context')
    context.drawImage(bitmap, 0, 0)
    return Math.min(...spots.map(({ x, y }) => {
      const { data } = context.getImageData(Math.round(x) - 1, Math.round(y) - 1, 3, 3)
      let best = -255
      for (let i = 0; i < data.length; i += 4) best = Math.max(best, data[i + 1] - data[i])
      return best
    }))
  }, { image, spots })
}

for (const { name, polar } of [{ name: 'isometric', polar: ISO_POLAR }, { name: 'top-down', polar: TOP_POLAR }]) {
  test(`${name} picks and outlines both floors at (8, 3) through four quarter turns`, async ({ page }) => {
    const canvas = await openTavern(page)
    if (name === 'top-down') await page.getByRole('button', { name: 'Top-down view' }).click()
    await expect(page.getByText(`View: ${name}`)).toBeVisible()
    let yaw = name === 'top-down' ? 0 : defaultPose(width).yaw
    for (let quarter = 0; quarter < 4; quarter++) {
      for (const [floor, cell] of [['Ground', LOWER], ['Balcony · 10 ft', UPPER]] as const) {
        await page.getByRole('button', { name: floor }).click()
        await expect(selection(page)).toHaveText('No selection')
        const view = { yaw, polar, level: cell.z }
        await canvas.click({ position: await project(canvas, view, cell) })
        await expect(selection(page)).toHaveText('Selected ' + named(cell))
        await page.mouse.move(0, 0)
        await expect.poll(() => outlineStrength(page, canvas, view, cell)).toBeGreaterThan(30)
      }
      await turn(page)
      yaw = rotateYaw(yaw, 1)
    }
  })
}

test('All floors never selects the ground hidden under the balcony', async ({ page }) => {
  const canvas = await openTavern(page)
  let yaw = defaultPose(width).yaw
  for (let quarter = 0; quarter < 4; quarter++) {
    const view = { yaw, polar: ISO_POLAR, level: 0 }
    await canvas.click({ position: await project(canvas, view, LOWER) })
    await expect(selection(page)).toHaveText(/^Selected tile \d+, \d+, elevation 2$/)
    await canvas.click({ position: await project(canvas, view, UPPER) })
    await expect(selection(page)).toHaveText('Selected ' + named(UPPER))
    await turn(page)
    yaw = rotateYaw(yaw, 1)
  }
})

test('a camera turn keeps the selection and refreshes the tile under a still pointer', async ({ page }) => {
  const canvas = await openTavern(page)
  await page.getByRole('button', { name: 'Ground' }).click()
  await page.getByRole('button', { name: 'Top-down view' }).click()
  await expect(page.getByText('View: top-down')).toBeVisible()
  const spot = await project(canvas, { yaw: 0, polar: TOP_POLAR, level: 0 }, LOWER)
  await canvas.click({ position: spot })
  await expect(selection(page)).toHaveText('Selected ' + named(LOWER))
  await expect(page.getByText('Hovered ' + named(LOWER))).toBeVisible()

  // A quarter turn about (6, 5) puts (4, 2) where (8, 3) was. The mouse has not moved.
  await page.keyboard.press('e')
  await expect(selection(page)).toHaveText('Selected ' + named(LOWER))
  await expect(page.getByText('Hovered ' + named({ x: 4, y: 2, z: 0 }))).toBeVisible()
  await page.mouse.down()
  await page.mouse.up()
  await expect(selection(page)).toHaveText('Selected ' + named({ x: 4, y: 2, z: 0 }))

  // Leaving the map clears the hover, and later camera commands must not bring it back.
  await page.mouse.move(0, 0)
  await expect(page.getByText(/^Hovered tile/)).toHaveCount(0)
  await page.keyboard.press('e')
  await page.keyboard.press('t')
  await expect(page.getByText('View: isometric')).toBeVisible()
  await expect(page.getByText(/^Hovered tile/)).toHaveCount(0)
})

test('wheel zoom refreshes the tile under a still pointer', async ({ page }) => {
  const canvas = await openTavern(page)
  await page.getByRole('button', { name: 'Ground' }).click()
  await page.getByRole('button', { name: 'Top-down view' }).click()
  await expect(page.getByText('View: top-down')).toBeVisible()
  await canvas.hover({ position: await project(canvas, { yaw: 0, polar: TOP_POLAR, level: 0 }, { x: 11, y: 5, z: 0 }) })
  await expect(page.getByText('Hovered ' + named({ x: 11, y: 5, z: 0 }))).toBeVisible()
  // Zooming in about the map centre brings a nearer column under the pointer.
  // Each wheel event is one fixed zoom step, whatever its delta.
  for (let step = 0; step < 6; step++) await page.mouse.wheel(0, -100)
  await expect(page.getByText(/^Hovered tile ([6-9]|10), 5, elevation 0$/)).toBeVisible()
})

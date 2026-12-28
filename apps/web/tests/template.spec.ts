import { expect, test } from '@playwright/test'

test('inspect stacked tavern floors without changing the room', async ({ page }) => {
  const sockets: string[] = []
  page.on('websocket', socket => sockets.push(socket.url()))
  await page.goto('/')
  await page.getByRole('link', { name: 'Maps', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Lantern Tavern' })).toBeVisible()
  await expect(page.getByText('131 SURFACES', { exact: false })).toBeVisible()
  const canvas = page.locator('canvas')
  const pickCenter = async (level: number) => {
    await expect(page.locator('.map-pin').first()).toBeVisible()
    if (level === 1) await page.getByRole('button', { name: 'Top-down view' }).click()
    await expect(page.getByText('View: top-down')).toBeVisible()
    const rect = await canvas.boundingBox()
    if (!rect) throw new Error('Missing map')
    // The 12×10 board centers at (6, 5). Both levels support (8, 3).
    const zoom = Math.min(rect.width / (22 / Math.SQRT2 + 1), rect.height / 14)
    await canvas.click({ position: { x: rect.width / 2 + 2.5 * zoom, y: rect.height / 2 - 1.5 * zoom } })
    await expect(page.getByRole('status', { name: 'Selection' })).toHaveText(`Selected tile 8, 3, elevation ${level}`)
  }
  await pickCenter(1)
  await page.getByRole('button', { name: 'Ground' }).click()
  await expect(page.locator('.map-pin')).toHaveText('Entry')
  await pickCenter(0)
  await page.getByRole('button', { name: /Balcony/ }).click()
  await expect(page.locator('.map-pin')).toHaveText('Lookout')
  await expect(page.getByText('12 SURFACES', { exact: false })).toBeVisible()
  expect(sockets.some(url => url.includes('/rooms/'))).toBe(false)
})

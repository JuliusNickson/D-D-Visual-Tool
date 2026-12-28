import { test, expect } from '@playwright/test'

test('workshop navigates to the 3D scene and camera controls', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Battlefield workshop' })).toBeVisible()
  await page.getByRole('link', { name: 'Open battlefield' }).click()
  await expect(page.getByRole('region', { name: '3D battlefield' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reset camera' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Rotate camera clockwise' })).toBeVisible()
  await expect(page.locator('canvas')).toBeVisible()
  await page.getByRole('button', { name: /Warden/ }).click()
  await expect(page.getByRole('status', { name: 'Selection' })).toHaveText('Selected Warden (ally)')
  await page.getByRole('button', { name: 'Rotate camera counterclockwise' }).click()
  await page.getByRole('button', { name: 'Top-down view' }).click()
  await expect(page.getByRole('button', { name: 'Isometric view' })).toBeVisible()
  await expect(page.getByRole('status', { name: 'Selection' })).toHaveText('Selected Warden (ally)')
  await page.getByRole('button', { name: 'Reset camera' }).click()
  await expect(page.getByText('View: isometric')).toBeVisible()
  await expect(page.getByRole('status', { name: 'Selection' })).toHaveText('Selected Warden (ally)')
})

test('live API and WebSocket handshake', async ({ page }) => {
  test.skip(process.env.VTT_EXPECT_API !== '1', 'requires running Rust API')
  await page.goto('/')
  await expect(page.getByText('API: online')).toBeVisible()
  await expect(page.getByText('WebSocket: connected')).toBeVisible()
  await expect(page.getByText('Database: not configured')).toBeVisible()
})

test('top-down picking distinguishes a raised tile and both labeled tokens', async ({ page }) => {
  await page.goto('/battlefield')
  await expect(page.locator('.token-label', { hasText: 'Warden' })).toBeVisible()
  await expect(page.locator('.token-label', { hasText: 'Sentry' })).toBeVisible()
  await page.getByRole('button', { name: 'Top-down view' }).click()
  await expect(page.getByText('View: top-down')).toBeVisible()
  const canvas = page.locator('canvas')
  const rect = await canvas.boundingBox()
  if (!rect) throw new Error('Missing battlefield canvas')
  // Reset zoom is 25 CSS pixels per cell, centered at the (10,10) grid corner.
  const clickCell = (x: number, y: number) => canvas.click({
    position: { x: rect.width / 2 + (x - 9.5) * 25, y: rect.height / 2 + (y - 9.5) * 25 },
  })
  const status = page.getByRole('status', { name: 'Selection' })
  await clickCell(8, 3)
  await expect(status).toHaveText('Selected Warden (ally)')
  await clickCell(12, 12)
  await expect(status).toHaveText('Selected tile 12, 12, elevation 1')
  await clickCell(14, 14)
  await expect(status).toHaveText('Selected Sentry (enemy)')
})

test('all camera controls fit on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 })
  await page.goto('/battlefield')
  const buttons = page.locator('.toolbar-actions button')
  await expect(buttons).toHaveCount(4)
  for (const button of await buttons.all()) await expect(button).toBeInViewport({ ratio: 0.99 })
})

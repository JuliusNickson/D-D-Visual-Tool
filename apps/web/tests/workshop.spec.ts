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
  await expect(page.getByRole('status')).toHaveText('Selected Warden (ally)')
  await page.getByRole('button', { name: 'Rotate camera counterclockwise' }).click()
  await page.getByRole('button', { name: 'Top-down view' }).click()
  await expect(page.getByRole('button', { name: 'Isometric view' })).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('Selected Warden (ally)')
  await page.getByRole('button', { name: 'Reset camera' }).click()
  await expect(page.getByText('View: isometric')).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('Selected Warden (ally)')
})

test('live API and WebSocket handshake', async ({ page }) => {
  test.skip(process.env.VTT_EXPECT_API !== '1', 'requires running Rust API')
  await page.goto('/')
  await expect(page.getByText('API: online')).toBeVisible()
  await expect(page.getByText('WebSocket: connected')).toBeVisible()
  await expect(page.getByText('Database: not configured')).toBeVisible()
})

import { expect, test, type Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const inspector = (page: Page) => page.getByRole('region', { name: 'Debug inspector' })

test('debug fights need the local editor and never start on load', async ({ page }) => {
  let writes = 0
  await page.route('**/api/v1/editor-session', route => route.fulfill({ status: 404 }))
  await page.route('**/api/v1/map-templates/*/combats', route => { writes++; return route.abort() })
  await page.goto('/battlefield/debug')
  await expect(page.getByRole('alert')).toContainText('PostgreSQL')
  await button(page, 'Reconnect').click()
  expect(writes).toBe(0)
})

test.describe('debug fight', () => {
  test.skip(process.env.VTT_EXPECT_LIBRARY !== '1', 'requires disposable PostgreSQL and local DM API')
  test.setTimeout(90_000)

  test('starts a tavern fight and checks doors, breaking and collapse from the inspector', async ({ page }) => {
    await page.goto('/battlefield/debug')
    await expect(page.getByRole('heading', { name: 'Debug fight' })).toBeVisible()
    await button(page, 'Start tavern debug fight').click()
    await expect(page.getByRole('heading', { name: 'Debug tavern' })).toBeVisible()
    await expect(page.getByText('DEBUG FIGHT')).toBeVisible()
    await expect(inspector(page)).toContainText('Closed')
    await expect(inspector(page)).toContainText('Debug scout')
    await expect(inspector(page)).toContainText('Ground (5, 9)')
    await expect(inspector(page)).toContainText('Debug lookout')
    await expect(inspector(page)).toContainText('Balcony (9, 3)')
    await expect(button(page, 'Terrain & destruction')).toHaveAttribute('aria-expanded', 'true')

    await inspector(page).getByRole('button', { name: 'Lock door' }).click()
    await expect(inspector(page)).toContainText('Locked')
    await expect(page.getByRole('status', { name: 'Door state' })).toContainText('Locked')

    await inspector(page).getByRole('button', { name: 'Give crate 20 HP' }).click()
    await expect(inspector(page)).toContainText('20/20 HP')
    page.once('dialog', dialog => dialog.accept())
    await inspector(page).getByRole('button', { name: 'Break crate' }).click()
    await expect(inspector(page)).toContainText('the crate at Ground (2, 2)')

    page.once('dialog', dialog => dialog.accept())
    await inspector(page).getByRole('button', { name: 'Collapse lookout square' }).click()
    await expect(inspector(page)).toContainText('Unsupported creatures')
    await expect(inspector(page)).toContainText('Debug lookout')
    await expect(page.getByRole('region', { name: 'Pending falls' })).toContainText('Debug lookout')
    await page.reload()
    await expect(inspector(page)).toContainText('Locked')
    await expect(page.getByRole('region', { name: 'Pending falls' })).toBeVisible()
  })
})

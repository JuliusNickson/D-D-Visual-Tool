import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'

const key = process.env.VTT_EDITOR_KEY
const live = process.env.VTT_EXPECT_LIBRARY === '1'

async function unlock(page: Page) {
  await page.goto('/maps')
  await page.getByText('Unlock local DM library').click()
  await page.getByLabel('DM key').fill(key ?? '')
  await page.getByRole('button', { name: 'Unlock' }).click()
}

async function remove(page: Page, name: string) {
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  const confirm = page.getByRole('button', { name: 'Confirm delete' })
  await expect(confirm).toBeDisabled()
  await page.getByLabel('Type “' + name + '”').fill(name)
  await confirm.click()
  await expect(page).toHaveURL(/\/maps$/)
}

test('locked library keeps the offline example independent', async ({ page }) => {
  const calls: string[] = []
  page.on('request', r => { if (r.url().includes('/map-templates')) calls.push(r.url()) })
  await page.goto('/maps')
  await expect(page.getByRole('heading', { name: 'Lantern Tavern' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'New map' })).toHaveCount(0)
  expect(calls).toEqual([])
})

test('unavailable storage leaves the example usable and the library locked', async ({ page }) => {
  await page.route('**/api/v1/map-templates', route => route.fulfill({
    status: 503, json: { code: 'unavailable', message: 'Map storage is unavailable.', issues: [] },
  }))
  await page.goto('/maps')
  await page.getByText('Unlock local DM library').click()
  await page.getByLabel('DM key').fill(randomUUID())
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByRole('alert')).toContainText('storage is unavailable')
  await expect(page.getByRole('link', { name: 'New map' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Balcony · 10 ft' })).toBeVisible()
})

test('DM library creates, reopens, duplicates, resolves stale saves and deletes', async ({ page, context }) => {
  test.skip(!live, 'requires opt-in isolated library')
  test.setTimeout(90000)
  if (!key) throw new Error('Set VTT_EDITOR_KEY for the library test')
  const name = 'Hall ' + randomUUID().slice(0, 8)
  await unlock(page)
  await page.getByRole('link', { name: 'New map' }).click()
  await page.setViewportSize({ width: 375, height: 780 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByLabel('Map name').fill(name)
  await page.getByLabel('Width').fill('7')
  await page.getByLabel('Height').fill('4')
  await page.getByRole('button', { name: 'Create map' }).click()
  await expect(page.getByText(/28 SURFACES/)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.reload()
  await expect(page.getByLabel('Map name')).toHaveValue(name)
  await expect(page.getByText(/Revision 1/)).toBeVisible()
  const second = await context.newPage()
  await unlock(second)
  await second.getByRole('link', { name: 'Open ' + name }).click()
  await second.getByLabel('Map name').fill(name + ' East')
  await page.getByLabel('Map name').fill(name + ' West')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText(/Revision 2/)).toBeVisible()
  await second.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(second.getByRole('alert')).toContainText('changed')
  await expect(second.getByLabel('Map name')).toHaveValue(name + ' East')
  await second.getByRole('button', { name: 'Save As' }).click()
  await second.getByRole('button', { name: 'Save copy' }).click()
  await expect(second.getByRole('heading', { name: name + ' East' })).toBeVisible()
  await remove(second, name + ' East')
  await second.close()
  await page.getByRole('button', { name: 'Duplicate' }).click()
  await page.getByRole('button', { name: 'Save copy' }).click()
  await expect(page.getByRole('heading', { name: name + ' West copy' })).toBeVisible()
  await remove(page, name + ' West copy')
  await page.getByRole('link', { name: 'Open ' + name + ' West', exact: true }).click()
  await remove(page, name + ' West')
  await page.getByRole('link', { name: 'Copy Lantern Tavern' }).click()
  await page.getByLabel('Map name').fill(name)
  await page.getByRole('button', { name: 'Create map' }).click()
  await expect(page.getByRole('button', { name: 'Balcony · 10 ft' })).toBeVisible()
  await remove(page, name)
  await page.getByRole('button', { name: 'Lock library' }).click()
  await page.reload()
  await expect(page.getByText('Unlock local DM library')).toBeVisible()
})

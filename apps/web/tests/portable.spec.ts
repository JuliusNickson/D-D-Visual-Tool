import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { lanternTavern } from '../../../shared/lantern-tavern'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const input = (page: Page, buffer: Buffer) =>
  page.getByLabel('Map file').setInputFiles({ name: 'map.json', mimeType: 'application/json', buffer })
const local = (page: Page) => expect(page.getByText('Draft saved locally')).toBeVisible()

async function exportMap(page: Page) {
  const ready = page.waitForEvent('download')
  await button(page, 'Export JSON').click()
  return readFile(await (await ready).path())
}

test('a rejected import leaves the current draft intact, then the tavern round-trips independently', async ({ page }) => {
  test.setTimeout(60000)
  await page.goto('/maps/new?from=tavern')
  await button(page, 'Create map').click()
  await local(page)
  const file = await exportMap(page)
  await page.getByRole('link', { name: 'All maps' }).click()
  await page.getByRole('link', { name: 'Import JSON' }).click()
  const review = page.getByRole('region', { name: 'Import map' })
  await input(page, file)
  await expect(review.getByText(/132 surfaces/)).toBeVisible()
  const unknown = JSON.parse(file.toString())
  unknown.mapData.props[0].assetId = 'unlisted'
  for (const [bytes, error] of [
    [Buffer.from('{'), /valid UTF-8/],
    [Buffer.from(JSON.stringify(unknown)), /supported assets/],
    [Buffer.alloc(2097153), /2 MiB map limit/],
  ] as const) {
    await input(page, bytes)
    await expect(review.getByRole('alert')).toHaveText(error)
    await expect(button(page, 'Open unsaved copy')).toHaveCount(0)
  }
  await input(page, file)
  await button(page, 'Open unsaved copy').click()
  await expect(page.getByText('Unsaved changes')).toBeVisible()
  await expect(button(page, 'Undo')).toBeDisabled()
  await local(page)
  expect(JSON.parse((await exportMap(page)).toString())).toEqual(JSON.parse(file.toString()))
  await page.getByLabel('Map name').fill('Second inn')
  await local(page)
  await page.getByRole('link', { name: 'All maps' }).click()
  const drafts = page.getByRole('region', { name: 'Local drafts' })
  await expect(drafts.getByRole('listitem')).toHaveCount(2)
  await expect(drafts).toContainText('Second inn')
  await drafts.getByRole('listitem').filter({ hasText: 'Lantern Tavern copy' }).getByRole('link').click()
  expect(JSON.parse((await exportMap(page)).toString())).toEqual(JSON.parse(file.toString()))
})

test('an imported file creates a new template only on Save, and a delayed response preserves a newer draft', async ({ page, context }) => {
  test.skip(process.env.VTT_EXPECT_LIBRARY !== '1', 'requires isolated PostgreSQL')
  test.setTimeout(60000)
  const name = 'Inn ' + randomUUID().slice(0, 8)
  await page.goto('/maps/new?from=tavern')
  await page.getByLabel('Map name').fill(name)
  await button(page, 'Create map').click()
  await button(page, 'Save').click()
  await expect(page.getByText(/Revision 1 · Saved/)).toBeVisible()
  const original = page.url()
  const file = await exportMap(page)
  expect(JSON.parse(file.toString())).toMatchObject({ name, schemaVersion: lanternTavern.schemaVersion })
  const other = await context.newPage()
  let writes = 0
  other.on('request', request => {
    if (request.url().endsWith('/map-templates') && request.method() === 'POST') writes++
  })
  await other.goto('/maps/new?from=file')
  await input(other, file)
  await button(other, 'Open unsaved copy').click()
  await local(other)
  expect(writes).toBe(0)
  await button(other, 'Save').click()
  await expect(other.getByText(/Revision 1 · Saved/)).toBeVisible()
  expect(other.url()).not.toBe(original)
  expect(writes).toBe(1)
  expect(JSON.parse((await exportMap(other)).toString())).toEqual(JSON.parse(file.toString()))

  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/map-templates/*', async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    await gate
    await route.continue()
  })
  await page.getByLabel('Map name').fill(name + ' saved')
  await local(page)
  await button(page, 'Save').click()
  await expect(page.getByText(/Working…/)).toBeVisible()
  const restored = await context.newPage()
  try {
    await restored.goto('/maps')
    await restored.getByRole('link', { name: 'Restore' }).click()
    await restored.getByLabel('Map name').fill(name + ' newer')
    await local(restored)
  } finally { release() }
  await expect(page.getByText(/Revision 2 · Saved/)).toBeVisible()
  await restored.goto('/maps')
  const drafts = restored.getByRole('region', { name: 'Local drafts' })
  await expect(drafts.getByRole('listitem')).toHaveCount(1)
  await expect(drafts).toContainText(name + ' newer')
  for (const [tab, savedName] of [[page, name + ' saved'], [other, name]] as const) {
    await button(tab, 'Delete').click()
    await tab.getByLabel('Type “' + savedName + '”').fill(savedName)
    await button(tab, 'Confirm delete').click()
    await expect(tab).toHaveURL(/\/maps$/)
  }
})

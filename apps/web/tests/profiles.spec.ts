import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('browse profiles by keyboard and safely import a file on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 820 })
  await page.goto('/profiles')
  await expect(page.getByRole('heading', { name: 'Mira Ashfall' })).toBeVisible()
  await page.getByRole('button', { name: /Cinder Hound/ }).press('Enter')
  await expect(page.getByText('Ember bite')).toBeVisible()
  await page.getByLabel('Find a profile').fill('Nobody')
  await expect(page.getByText('No matching profiles.')).toBeVisible()
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export JSON' }).click()
  const bytes = await readFile(await (await file).path())
  const data = JSON.parse(bytes.toString())
  expect(data.name).toBe('Cinder Hound')
  expect(data).not.toHaveProperty('currentHp')
  const input = page.locator('input[type=file]')
  await input.setInputFiles({ name:'bad.json', mimeType:'application/json',
    buffer: Buffer.from(JSON.stringify({ ...data, aurora: '/etc/file' })) })
  await expect(page.getByText(/without a URL or path/)).toBeVisible()
  await expect(page.getByText('Ember bite')).toBeVisible()
  await input.setInputFiles({ name: 'copy.json', mimeType: 'application/json', buffer: bytes })
  await expect(page.getByText(/Imported preview/)).toBeVisible()
  await expect(page.getByRole('article').getByRole('link')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})

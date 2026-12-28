import { expect, test, type Page } from '@playwright/test'

const live = process.env.VTT_EXPECT_API === '1'

async function openLive(page: Page) {
  await page.goto('/battlefield/live')
  await expect(page.getByRole('button', { name: /Scout/ })).toBeVisible()
  await expect(page.locator('.token-label[data-token-id="00000000-0000-0000-0000-000000000001"]')).toHaveAttribute('data-cell', '9,9,0')
  await expect(page.locator('.token-label[data-token-id="00000000-0000-0000-0000-000000000002"]')).toHaveAttribute('data-cell', '8,9,0')
  await expect(page.getByText('4 blocked cells')).toBeVisible()
}

async function clickCell(page: Page, x: number, y: number) {
  const topDown = page.getByRole('button', { name: 'Top-down view' })
  if (await topDown.isVisible()) await topDown.click()
  await expect(page.getByText('View: top-down')).toBeVisible()
  const canvas = page.locator('canvas')
  const rect = await canvas.boundingBox()
  if (!rect) throw new Error('Missing battlefield canvas')
  await canvas.click({
    position: { x: rect.width / 2 + (x - 9.5) * 25, y: rect.height / 2 + (y - 9.5) * 25 },
  })
}

test.describe('live room', () => {
  test.skip(!live, 'requires the demo room')

  test('two browsers share a confirmed Scout move and reject a blocked step', async ({ browser }) => {
    const first = await browser.newContext()
    const second = await browser.newContext()
    const a = await first.newPage()
    const b = await second.newPage()
    await openLive(a)
    await openLive(b)

    await a.getByRole('button', { name: /Scout/ }).click()
    await clickCell(a, 9, 8)
    await expect(a.getByRole('status', { name: 'Room status' })).toHaveText('That cell is blocked.')
    await expect(a.locator('.token-label[data-token-id="00000000-0000-0000-0000-000000000001"]')).toHaveAttribute('data-cell', '9,9,0')
    await expect(b.locator('.token-label[data-token-id="00000000-0000-0000-0000-000000000001"]')).toHaveAttribute('data-cell', '9,9,0')

    await a.getByRole('button', { name: /Sentry/ }).click()
    await clickCell(a, 8, 10)
    await expect(a.getByRole('status', { name: 'Room status' })).toHaveText('That token cannot be moved.')
    await expect(b.locator('.token-label[data-token-id="00000000-0000-0000-0000-000000000002"]')).toHaveAttribute('data-cell', '8,9,0')

    await a.getByRole('button', { name: /Scout/ }).click()
    await clickCell(a, 10, 9)
    await expect(a.locator('.token-label[data-token-id="00000000-0000-0000-0000-000000000001"]')).toHaveAttribute('data-cell', '10,9,0')
    await expect(b.locator('.token-label[data-token-id="00000000-0000-0000-0000-000000000001"]')).toHaveAttribute('data-cell', '10,9,0')
    await b.getByRole('button', { name: 'Rotate camera counterclockwise' }).click()
    await b.getByRole('button', { name: 'Top-down view' }).click()
    const canvas = b.locator('canvas')
    const rect = await canvas.boundingBox()
    if (!rect) throw new Error('Missing battlefield canvas')
    await canvas.click({ position: { x: rect.width / 2 + (10 - 9.5) * 25, y: rect.height / 2 + (9 - 9.5) * 25 } })
    await expect(b.getByRole('status', { name: 'Selection' })).toHaveText('Selected Scout (controllable)')

    await second.close()
    await a.getByRole('button', { name: /Scout/ }).click()
    await clickCell(a, 10, 10)
    await expect(a.locator('.token-label[data-token-id="00000000-0000-0000-0000-000000000001"]')).toHaveAttribute('data-cell', '10,10,0')

    const again = await browser.newContext()
    const restored = await again.newPage()
    await restored.goto('/battlefield/live')
    await expect(restored.locator('.token-label[data-token-id="00000000-0000-0000-0000-000000000001"]')).toHaveAttribute('data-cell', '10,10,0')
    await again.close()
    await first.close()
  })
})

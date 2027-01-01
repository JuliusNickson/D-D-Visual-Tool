import { expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import type { MapCell, MapTemplate } from '../../../shared/protocol'
import { exampleProfiles } from '../../../shared/profiles'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

export async function startSavedFight(page: Page, tavern: MapTemplate, at: MapCell[], abilities = exampleProfiles[0].abilities) {
  const name = 'Mage ' + randomUUID().slice(0, 6)
  await page.goto('/')
  const id = await page.evaluate(async ({ tavern, profile, at, moduleUrl }) => {
    const { localEditor, record }: typeof import('../src/services/localEditor') = await import(moduleUrl)
    const send = await localEditor()
    if (!send) throw new Error('Editor unavailable')
    const map = await send('/api/v1/map-templates', 'POST', tavern)
    const actor = await send('/api/v1/profiles', 'POST', profile)
    if (!record(map) || !record(actor)) throw new Error('Missing map or profile')
    const reply = await send('/api/v1/map-templates/' + map.id + '/combats', 'POST', {
      requestId: crypto.randomUUID(), expectedRevision: 1,
      combatants: at.map(position => ({ profileId: actor.id, profileRevision: 1, at: position, initiative: 0 })),
    })
    if (!record(reply) || !record(reply.combat) || typeof reply.combat.id !== 'string') throw new Error('Missing draft')
    return reply.combat.id
  }, { tavern, profile: { ...exampleProfiles[0], name, abilities }, at, moduleUrl: '/src/services/localEditor.ts' })
  await page.goto('/battlefield/combat/' + id)
  await button(page, 'Start combat').click()
  await expect(button(page, 'End turn')).toBeVisible()
  return name
}

import { describe, expect, it } from 'vitest'
import snapshot from '../../../../shared/demo-snapshot.json' with { type: 'json' }
import { parseRoomEvent } from '../services/roomProtocol'
import { liveScene, previewScene } from './sceneData'

describe('scene data', () => {
  it('keeps the preview map separate from the live room', () => {
    const preview = previewScene()
    expect(preview.mode).toBe('preview')
    expect(preview.tokens.map((token) => token.name)).toEqual(['Warden', 'Sentry'])
    expect(preview.tokens.some((token) => token.cell.z === 1)).toBe(true)
    expect(preview.pieceGroups.length).toBeGreaterThan(0)
    expect(preview.blocked).toHaveLength(0)
  })

  it('builds the live scene from the snapshot only', () => {
    const parsed = parseRoomEvent(snapshot)
    if (!parsed || parsed.type !== 'snapshot') throw new Error('fixture')
    const live = liveScene(parsed.map, parsed.tokens)
    expect(live.mode).toBe('live')
    expect(live.tokens.map((token) => `${token.name}:${token.cell.x},${token.cell.y},${token.cell.z}`)).toEqual([
      'Scout:9,9,0',
      'Sentry:8,9,0',
    ])
    expect(live.blocked).toHaveLength(4)
    expect(live.pieceGroups).toHaveLength(0)
    expect(live.surfaces).toHaveLength(400)
    expect(live.tokens.some((token) => token.name === 'Warden')).toBe(false)
  })
})

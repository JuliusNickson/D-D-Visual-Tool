import { describe, expect, it } from 'vitest'
import snapshot from '../../../../shared/demo-snapshot.json' with { type: 'json' }
import { parseRoomEvent } from './roomProtocol'

describe('room event validation', () => {
  it('accepts the generated demo snapshot', () => {
    const parsed = parseRoomEvent(snapshot)
    expect(parsed?.type).toBe('snapshot')
    if (parsed?.type !== 'snapshot') return
    expect(parsed.tokens.map((token) => token.name)).toEqual(['Scout', 'Sentry'])
    expect(parsed.map.blocked).toHaveLength(4)
  })

  it('rejects a wrong room, version, or malformed position', () => {
    expect(parseRoomEvent({ ...snapshot, roomId: 'other' })).toBeNull()
    expect(parseRoomEvent({ ...snapshot, protocolVersion: 2 })).toBeNull()
    expect(parseRoomEvent({
      type: 'entity_moved',
      protocolVersion: 1,
      roomId: 'demo',
      requestId: 'req-1',
      revision: 1,
      entityId: '00000000-0000-0000-0000-000000000001',
      position: { x: 10.5, y: 9, z: 0 },
    })).toBeNull()
    expect(parseRoomEvent({ type: 'rejected', protocolVersion: 1, roomId: 'demo', requestId: null, revision: 0, code: 'nope' })).toBeNull()
  })
})

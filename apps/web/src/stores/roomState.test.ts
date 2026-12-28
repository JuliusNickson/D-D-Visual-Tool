import { describe, expect, it } from 'vitest'
import snapshot from '../../../../shared/demo-snapshot.json' with { type: 'json' }
import { parseRoomEvent } from '../services/roomProtocol'
import { beginPending, beginSocket, emptyRoom, reduceRoomEvent } from './roomState'

const parsed = parseRoomEvent(snapshot)
if (!parsed || parsed.type !== 'snapshot') throw new Error('fixture')
const initial = parsed

function opened() {
  const connected = beginSocket(emptyRoom(), 1)
  const result = reduceRoomEvent(connected, 1, initial)
  return result.state
}

describe('room revision store', () => {
  it('replaces state from a snapshot, including a lower revision after restart', () => {
    const moved = reduceRoomEvent(opened(), 1, {
      type: 'entity_moved',
      protocolVersion: 1,
      roomId: 'demo',
      requestId: 'move-1',
      revision: 1,
      entityId: '00000000-0000-0000-0000-000000000001',
      position: { x: 10, y: 9, z: 0 },
    }).state
    expect(moved.tokens[0]?.position).toEqual({ x: 10, y: 9, z: 0 })
    const restarted = reduceRoomEvent(moved, 1, initial).state
    expect(restarted.revision).toBe(0)
    expect(restarted.tokens[0]?.position).toEqual({ x: 9, y: 9, z: 0 })
  })

  it('ignores duplicate revisions and events from an old socket', () => {
    const state = opened()
    const event = {
      type: 'entity_moved' as const,
      protocolVersion: 1 as const,
      roomId: 'demo' as const,
      requestId: 'move-1',
      revision: 1,
      entityId: '00000000-0000-0000-0000-000000000001',
      position: { x: 10, y: 9, z: 0 },
    }
    const once = reduceRoomEvent(state, 1, event).state
    const twice = reduceRoomEvent(once, 1, event).state
    expect(twice.revision).toBe(1)
    expect(twice.tokens[0]?.position).toEqual({ x: 10, y: 9, z: 0 })
    const staleSocket = reduceRoomEvent(twice, 0, { ...event, revision: 2, position: { x: 10, y: 10, z: 0 } }).state
    expect(staleSocket.revision).toBe(1)
  })

  it('asks for resync on a lost revision and leaves tokens unchanged', () => {
    const result = reduceRoomEvent(opened(), 1, {
      type: 'entity_moved',
      protocolVersion: 1,
      roomId: 'demo',
      requestId: 'move-2',
      revision: 2,
      entityId: '00000000-0000-0000-0000-000000000001',
      position: { x: 10, y: 9, z: 0 },
    })
    expect(result.resync).toBe(true)
    expect(result.state.revision).toBe(0)
    expect(result.state.tokens[0]?.position).toEqual({ x: 9, y: 9, z: 0 })
    expect(result.state.awaitingSnapshot).toBe(true)
  })

  it('keeps positions when a move is rejected and resyncs a stale revision', () => {
    const pending = beginPending(opened(), 'move-3')
    const blocked = reduceRoomEvent(pending, 1, {
      type: 'rejected',
      protocolVersion: 1,
      roomId: 'demo',
      requestId: 'move-3',
      revision: 0,
      code: 'blocked',
    })
    expect(blocked.resync).toBe(false)
    expect(blocked.state.pendingRequestId).toBeNull()
    expect(blocked.state.tokens[0]?.position).toEqual({ x: 9, y: 9, z: 0 })
    expect(blocked.state.message).toBe('That cell is blocked.')
    const stale = reduceRoomEvent(beginPending(opened(), 'move-4'), 1, {
      type: 'rejected',
      protocolVersion: 1,
      roomId: 'demo',
      requestId: 'move-4',
      revision: 0,
      code: 'stale_revision',
    })
    expect(stale.resync).toBe(true)
    expect(stale.state.awaitingSnapshot).toBe(true)
    const outside = reduceRoomEvent(beginPending(opened(), 'move-5'), 1, {
      type: 'rejected',
      protocolVersion: 1,
      roomId: 'demo',
      requestId: 'move-5',
      revision: 0,
      code: 'outside_map',
    })
    expect(outside.resync).toBe(false)
    expect(outside.state.tokens[0]?.position).toEqual({ x: 9, y: 9, z: 0 })
    expect(outside.state.message).toBe('That cell is outside the map.')
  })
})

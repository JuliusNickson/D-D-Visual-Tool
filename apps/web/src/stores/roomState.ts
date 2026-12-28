import type { MapView, RoomEvent, TokenView } from '../../../../shared/protocol'
import { REJECTION_TEXT } from '../services/roomProtocol'

export type RoomConnection = 'connecting' | 'open' | 'closed'

export type RoomState = {
  generation: number
  connection: RoomConnection
  awaitingSnapshot: boolean
  revision: number | null
  map: MapView | null
  tokens: TokenView[]
  pendingRequestId: string | null
  message: string
}

export type RoomReduceResult = {
  state: RoomState
  resync: boolean
}

export function emptyRoom(): RoomState {
  return {
    generation: 0,
    connection: 'closed',
    awaitingSnapshot: true,
    revision: null,
    map: null,
    tokens: [],
    pendingRequestId: null,
    message: 'Connecting to the demo room.',
  }
}

export function beginSocket(state: RoomState, generation: number): RoomState {
  return {
    ...state,
    generation,
    connection: 'connecting',
    awaitingSnapshot: true,
    pendingRequestId: null,
    message: 'Connecting to the demo room.',
  }
}

export function markSocketOpen(state: RoomState, generation: number): RoomState {
  if (generation !== state.generation) return state
  return { ...state, connection: 'open', message: state.map ? state.message : 'Waiting for the room snapshot.' }
}

export function markSocketClosed(state: RoomState, generation: number): RoomState {
  if (generation !== state.generation) return state
  return {
    ...state,
    connection: 'closed',
    awaitingSnapshot: true,
    pendingRequestId: null,
    message: 'Room disconnected. Waiting to reconnect.',
  }
}

export function beginPending(state: RoomState, requestId: string): RoomState {
  return { ...state, pendingRequestId: requestId, message: 'Move pending.' }
}

export function reduceRoomEvent(state: RoomState, generation: number, event: RoomEvent): RoomReduceResult {
  if (generation !== state.generation) return { state, resync: false }
  if (event.type === 'snapshot') {
    return {
      resync: false,
      state: {
        ...state,
        awaitingSnapshot: false,
        revision: event.revision,
        map: event.map,
        tokens: event.tokens,
        pendingRequestId: null,
        message: 'Room snapshot received.',
      },
    }
  }
  if (state.awaitingSnapshot || state.revision === null || !state.map) return { state, resync: false }
  if (event.type === 'entity_moved') {
    if (event.revision <= state.revision) return { state, resync: false }
    if (event.revision !== state.revision + 1) {
      return {
        resync: true,
        state: {
          ...state,
          awaitingSnapshot: true,
          pendingRequestId: null,
          message: 'A room update was missed. Resyncing.',
        },
      }
    }
    const tokens = state.tokens.map((token) => (
      token.entityId === event.entityId ? { ...token, position: event.position } : token
    ))
    if (!tokens.some((token) => token.entityId === event.entityId)) {
      return {
        resync: true,
        state: { ...state, awaitingSnapshot: true, pendingRequestId: null, message: 'A room update named an unknown token. Resyncing.' },
      }
    }
    return {
      resync: false,
      state: {
        ...state,
        revision: event.revision,
        tokens,
        pendingRequestId: state.pendingRequestId === event.requestId ? null : state.pendingRequestId,
        message: 'Move confirmed.',
      },
    }
  }
  const matched = event.requestId === null || event.requestId === state.pendingRequestId
  const stale = event.code === 'stale_revision'
  return {
    resync: stale,
    state: {
      ...state,
      awaitingSnapshot: stale ? true : state.awaitingSnapshot,
      pendingRequestId: matched || stale ? null : state.pendingRequestId,
      message: REJECTION_TEXT[event.code],
    },
  }
}

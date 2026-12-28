import {
  PROTOCOL_VERSION,
  type MapView,
  type Position,
  type Rejection,
  type RoomCommand,
  type RoomEvent,
  type TokenView,
} from '../../../../shared/protocol'

const REJECTIONS: readonly Rejection[] = [
  'invalid_message',
  'version_mismatch',
  'wrong_room',
  'request_conflict',
  'forbidden',
  'stale_revision',
  'outside_map',
  'not_cardinal',
  'blocked',
  'occupied',
  'revision_exhausted',
]

export const REJECTION_TEXT: Record<Rejection, string> = {
  invalid_message: 'The room rejected a malformed request.',
  version_mismatch: 'The room protocol version does not match.',
  wrong_room: 'The request named the wrong room.',
  request_conflict: 'That request id was already used for a different move.',
  forbidden: 'That token cannot be moved.',
  stale_revision: 'The room changed. Resyncing.',
  outside_map: 'That cell is outside the map.',
  not_cardinal: 'Move one orthogonal step.',
  blocked: 'That cell is blocked.',
  occupied: 'That cell is occupied.',
  revision_exhausted: 'The room cannot accept another revision.',
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object'
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value)
}

export function parsePosition(value: unknown): Position | null {
  if (!isRecord(value)) return null
  if (!isInt(value.x) || !isInt(value.y) || !isInt(value.z)) return null
  return { x: value.x, y: value.y, z: value.z }
}

function parseMap(value: unknown): MapView | null {
  if (!isRecord(value)) return null
  if (typeof value.id !== 'string' || value.id.length === 0) return null
  if (!isInt(value.width) || !isInt(value.height) || value.width < 1 || value.height < 1) return null
  if (value.width > 64 || value.height > 64) return null
  if (!isInt(value.elevation) || !isInt(value.cellFeet) || value.cellFeet < 1) return null
  if (typeof value.floorAssetId !== 'string' || !Array.isArray(value.blocked)) return null
  const blocked: Position[] = []
  for (const cell of value.blocked) {
    const position = parsePosition(cell)
    if (!position) return null
    if (position.x < 0 || position.y < 0 || position.x >= value.width || position.y >= value.height) return null
    blocked.push(position)
  }
  return {
    id: value.id,
    width: value.width,
    height: value.height,
    elevation: value.elevation,
    cellFeet: value.cellFeet,
    floorAssetId: value.floorAssetId,
    blocked,
  }
}

function parseToken(value: unknown, map: MapView): TokenView | null {
  if (!isRecord(value)) return null
  if (typeof value.entityId !== 'string' || value.entityId.length === 0) return null
  if (typeof value.name !== 'string' || value.name.length === 0 || value.name.length > 80) return null
  if (typeof value.assetId !== 'string' || typeof value.controllable !== 'boolean') return null
  const position = parsePosition(value.position)
  if (!position) return null
  if (position.x < 0 || position.y < 0 || position.x >= map.width || position.y >= map.height) return null
  return {
    entityId: value.entityId,
    name: value.name,
    assetId: value.assetId,
    position,
    controllable: value.controllable,
  }
}

export function parseRoomEvent(input: unknown): RoomEvent | null {
  if (!isRecord(input) || input.protocolVersion !== PROTOCOL_VERSION || input.roomId !== 'demo') return null
  if (input.type === 'snapshot') {
    if (!isInt(input.revision) || input.revision < 0) return null
    const map = parseMap(input.map)
    if (!map || !Array.isArray(input.tokens)) return null
    const tokens: TokenView[] = []
    const ids = new Set<string>()
    for (const item of input.tokens) {
      const token = parseToken(item, map)
      if (!token || ids.has(token.entityId)) return null
      ids.add(token.entityId)
      tokens.push(token)
    }
    return {
      type: 'snapshot',
      protocolVersion: PROTOCOL_VERSION,
      roomId: 'demo',
      revision: input.revision,
      map,
      tokens,
    }
  }
  if (input.type === 'entity_moved') {
    if (typeof input.requestId !== 'string' || input.requestId.length === 0) return null
    if (!isInt(input.revision) || input.revision < 1) return null
    if (typeof input.entityId !== 'string' || input.entityId.length === 0) return null
    const position = parsePosition(input.position)
    if (!position) return null
    return {
      type: 'entity_moved',
      protocolVersion: PROTOCOL_VERSION,
      roomId: 'demo',
      requestId: input.requestId,
      revision: input.revision,
      entityId: input.entityId,
      position,
    }
  }
  if (input.type === 'rejected') {
    if (input.requestId !== null && (typeof input.requestId !== 'string' || input.requestId.length === 0)) return null
    if (!isInt(input.revision) || input.revision < 0) return null
    if (typeof input.code !== 'string' || !REJECTIONS.includes(input.code as Rejection)) return null
    return {
      type: 'rejected',
      protocolVersion: PROTOCOL_VERSION,
      roomId: 'demo',
      requestId: input.requestId,
      revision: input.revision,
      code: input.code as Rejection,
    }
  }
  return null
}

export function moveCommand(entityId: string, destination: Position, expectedRevision: number, requestId: string): RoomCommand {
  return {
    type: 'move',
    protocolVersion: PROTOCOL_VERSION,
    roomId: 'demo',
    requestId,
    expectedRevision,
    payload: { entityId, destination },
  }
}

export function resyncCommand(): RoomCommand {
  return { type: 'resync', protocolVersion: PROTOCOL_VERSION, roomId: 'demo' }
}

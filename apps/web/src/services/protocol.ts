// M0 hand-maintained mirror of crates/protocol. Contract tests guard the fixture.
// Replace with generated types before expanding beyond the connection protocol.
export const PROTOCOL_VERSION = 1
export type DatabaseStatus = 'ready' | 'not_configured' | 'unavailable'
export type HealthResponse = {
  status: 'ok' | 'degraded'
  protocolVersion: number
  database: DatabaseStatus
}
export type ServerMessage =
  | { type: 'hello' | 'pong'; protocolVersion: number }
  | { type: 'error'; code: string; message: string }

export function parseHealth(input: unknown): HealthResponse | null {
  if (!input || typeof input !== 'object') return null
  const value = input as Record<string, unknown>
  if (
    (value.status === 'ok' || value.status === 'degraded') &&
    typeof value.protocolVersion === 'number' &&
    (value.database === 'ready' || value.database === 'not_configured' || value.database === 'unavailable')
  ) return { status: value.status, protocolVersion: value.protocolVersion, database: value.database }
  return null
}

export function parseMessage(input: unknown): ServerMessage | null {
  if (!input || typeof input !== 'object') return null
  const value = input as Record<string, unknown>
  if ((value.type === 'hello' || value.type === 'pong') && typeof value.protocolVersion === 'number') {
    return { type: value.type, protocolVersion: value.protocolVersion }
  }
  if (value.type === 'error' && typeof value.code === 'string' && typeof value.message === 'string') {
    return { type: value.type, code: value.code, message: value.message }
  }
  return null
}

import { describe, expect, it } from 'vitest'
import { parseHealth, parseMessage } from './protocol'

describe('M0 protocol', () => {
  it('parses the versioned server greeting', () => {
    expect(parseMessage({ type: 'hello', protocolVersion: 1 })).toEqual({ type: 'hello', protocolVersion: 1 })
  })
  it('rejects invalid types and unversioned replies', () => {
    expect(parseMessage({ type: 'hello' })).toBeNull()
    expect(parseMessage({ type: 'move' })).toBeNull()
    expect(parseHealth({ status: 'ok', protocolVersion: '1' })).toBeNull()
  })
  it('does not claim a database is connected', () => {
    expect(parseHealth({ status: 'ok', protocolVersion: 1, database: 'not_configured' })?.database).toBe('not_configured')
  })
})

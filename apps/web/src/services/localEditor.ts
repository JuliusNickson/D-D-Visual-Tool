export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export async function localEditor() {
  // Retire the manual credential left by earlier M2.2 previews.
  try { sessionStorage.removeItem('vtt.dm.session') } catch { /* Storage is optional. */ }
  let response: Response
  try {
    response = await fetch('/api/v1/editor-session', {
      method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'no-store',
    })
  } catch { throw new Error('Local API offline. Examples are still available.') }
  if (response.status === 404) return null
  const key = await response.text()
  if (!response.ok || !uuid.test(key)) throw new Error('Cannot start the local library. Check the API.')
  return requestWithKey(key)
}

export class LibraryFailure extends Error {
  status: number
  /** Where the server found the problem, when it says. */
  path?: string
  constructor(status: number, message: string, path?: string) {
    super(message)
    this.status = status
    this.path = path
  }
}

export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function requestWithKey(key: string) {
  return async function send(url: string, method = 'GET', document?: object, revision?: number) {
    const headers = new Headers({ Authorization: 'Bearer ' + key })
    if (document) headers.set('Content-Type', 'application/json')
    if (revision) headers.set('If-Match', '"' + revision + '"')
    let response: Response
    try {
      response = await fetch(url, { method, headers, cache: 'no-store', redirect: 'error', mode: 'same-origin', credentials: 'omit',
        body: document && JSON.stringify(document) })
    } catch { throw new LibraryFailure(0, 'Cannot reach the local library. Check the API and try again.') }
    if (method === 'DELETE' && response.status === 204) return null
    const data: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const message = record(data) && typeof data.message === 'string' ? data.message :
        'Library unavailable. Check that the local editor is enabled and PostgreSQL is running.'
      const issue = record(data) && Array.isArray(data.issues) ? data.issues[0] : undefined
      const detail = record(issue) && typeof issue.path === 'string' && typeof issue.problem === 'string'
        ? ' ' + issue.path + ' — ' + issue.problem.replaceAll('_', ' ') : ''
      throw new LibraryFailure(response.status, message + detail,
        record(issue) && typeof issue.path === 'string' ? issue.path : undefined)
    }
    if (!data || (record(data) && 'revision' in data && response.headers.get('ETag') !== '"' + data.revision + '"')) {
      throw new Error('Unexpected revision. Reload the library.')
    }
    return data
  }
}

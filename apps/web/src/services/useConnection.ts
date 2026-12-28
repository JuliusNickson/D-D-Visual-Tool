import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { parseHealth, parseMessage, PROTOCOL_VERSION } from './protocol'

export function useConnection() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: async () => {
      const response = await fetch('/health', { signal: AbortSignal.timeout(5000) })
      const parsed = parseHealth(await response.json())
      if (!parsed) throw new Error('Unexpected health response')
      return parsed
    },
    retry: false,
    refetchInterval: 10000,
  })
  const [socket, setSocket] = useState<'connecting' | 'connected' | 'offline' | 'incompatible'>('connecting')
  useEffect(() => {
    let active = true
    let connection: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let timeout: ReturnType<typeof setTimeout> | undefined
    function connect() {
      if (!active) return
      setSocket('connecting')
      const url = new URL('/api/v1/ws', window.location.href)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      connection = new WebSocket(url)
      timeout = setTimeout(() => connection?.close(), 5000)
      connection.onmessage = (event) => {
        if (!active) return
        try {
          const message = parseMessage(JSON.parse(event.data as string))
          if (message?.type === 'hello') {
            if (message.protocolVersion !== PROTOCOL_VERSION) {
              setSocket('incompatible')
              active = false
              connection?.close()
              return
            }
            connection?.send(JSON.stringify({ type: 'ping', protocolVersion: PROTOCOL_VERSION }))
          }
          if (message?.type === 'pong' && message.protocolVersion === PROTOCOL_VERSION) {
            clearTimeout(timeout)
            setSocket('connected')
          }
        } catch { /* Ignore invalid frames; the handshake times out. */ }
      }
      connection.onerror = () => connection?.close()
      connection.onclose = () => {
        clearTimeout(timeout)
        if (!active) return
        setSocket('offline')
        retry = setTimeout(connect, 3000)
      }
    }
    connect()
    return () => {
      active = false
      clearTimeout(retry)
      clearTimeout(timeout)
      connection?.close()
    }
  }, [])
  return { health, socket }
}

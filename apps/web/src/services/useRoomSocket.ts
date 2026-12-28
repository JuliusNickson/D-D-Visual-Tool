import { useEffect, useRef } from 'react'
import { moveCommand, parseRoomEvent, resyncCommand } from './roomProtocol'
import { useRoomStore } from '../stores/roomStore'
import type { Position } from '../../../../shared/protocol'

export function useRoomSocket() {
  const socketRef = useRef<WebSocket | null>(null)
  useEffect(() => {
    let active = true
    let generation = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      if (!active) return
      generation += 1
      const mine = generation
      useRoomStore.getState().openSocket(mine)
      const url = new URL('/api/v1/rooms/demo/ws', window.location.href)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      const socket = new WebSocket(url)
      socketRef.current = socket
      socket.onopen = () => {
        if (!active || mine !== useRoomStore.getState().generation) return
        useRoomStore.getState().socketOpened(mine)
      }
      socket.onmessage = (event) => {
        if (!active || mine !== useRoomStore.getState().generation) return
        let payload: unknown
        try {
          payload = JSON.parse(String(event.data))
        } catch {
          useRoomStore.getState().setMessage('Ignored an unreadable room frame.')
          return
        }
        const parsed = parseRoomEvent(payload)
        if (!parsed) {
          useRoomStore.getState().setMessage('Ignored an invalid room frame.')
          return
        }
        const resync = useRoomStore.getState().applyEvent(mine, parsed)
        if (resync && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify(resyncCommand()))
        }
      }
      socket.onerror = () => socket.close()
      socket.onclose = () => {
        if (!active || mine !== useRoomStore.getState().generation) return
        useRoomStore.getState().socketClosed(mine)
        retry = setTimeout(connect, 1500)
      }
    }
    connect()
    return () => {
      active = false
      clearTimeout(retry)
      socketRef.current?.close()
      socketRef.current = null
    }
  }, [])

  return {
    sendMove(entityId: string, destination: Position, expectedRevision: number, requestId: string) {
      const socket = socketRef.current
      if (!socket || socket.readyState !== WebSocket.OPEN) return false
      socket.send(JSON.stringify(moveCommand(entityId, destination, expectedRevision, requestId)))
      return true
    },
  }
}

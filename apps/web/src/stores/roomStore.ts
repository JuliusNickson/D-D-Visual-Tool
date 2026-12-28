import { create } from 'zustand'
import type { RoomEvent } from '../../../../shared/protocol'
import {
  beginPending,
  beginSocket,
  emptyRoom,
  markSocketClosed,
  markSocketOpen,
  reduceRoomEvent,
  type RoomState,
} from './roomState'

type RoomStore = RoomState & {
  openSocket: (generation: number) => void
  socketOpened: (generation: number) => void
  socketClosed: (generation: number) => void
  applyEvent: (generation: number, event: RoomEvent) => boolean
  setPending: (requestId: string) => void
  setMessage: (message: string) => void
}

export const useRoomStore = create<RoomStore>((set, get) => ({
  ...emptyRoom(),
  openSocket: (generation) => set(beginSocket(get(), generation)),
  socketOpened: (generation) => set(markSocketOpen(get(), generation)),
  socketClosed: (generation) => set(markSocketClosed(get(), generation)),
  applyEvent: (generation, event) => {
    const result = reduceRoomEvent(get(), generation, event)
    set(result.state)
    return result.resync
  },
  setPending: (requestId) => set(beginPending(get(), requestId)),
  setMessage: (message) => set({ message }),
}))

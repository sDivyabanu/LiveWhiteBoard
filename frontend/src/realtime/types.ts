import type { Role } from '../lib/types'

/** Board-space rectangle a participant is looking at (for follow mode). */
export type PresenceViewport = {
  x: number
  y: number
  w: number
  h: number
}

export type PresenceStroke = {
  points: number[]
  color: string
  width: number
}

/** Ephemeral per-participant state shared through Liveblocks presence. */
export type BoardPresence = {
  cursor: { x: number; y: number } | null
  viewport: PresenceViewport | null
  stroke: PresenceStroke | null
}

/** Set by the backend when it issues the access token; clients cannot change it. */
export type BoardUserMeta = {
  id: string
  info: { name: string; color: string; role: Role }
}

declare global {
  interface Liveblocks {
    Presence: BoardPresence
    UserMeta: BoardUserMeta
  }
}

export const INITIAL_PRESENCE: BoardPresence = { cursor: null, viewport: null, stroke: null }

/** Liveblocks room id of a board (must match the backend). */
export function roomId(boardId: string): string {
  return `lwb-${boardId}`
}

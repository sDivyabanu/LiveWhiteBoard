import { useEffect, useRef } from 'react'
import { ApiError, api } from '../lib/api'
import type { Role } from '../lib/types'

export const HEARTBEAT_MS = 30_000

interface Handlers {
  /** The participant's role changed (for example a link became read-only). */
  onRole: (role: Role) => void
  /** Access was removed; the participant must disconnect. */
  onLost: (err: ApiError) => void
}

/**
 * Keeps this participant's connection slot alive. The backend counts
 * simultaneous participants per share link with short leases; the
 * heartbeat renews the lease and reports the current role, so revoked links
 * and permission changes take effect within one interval. On page hide the
 * slot is released right away.
 */
export function useHeartbeat(boardId: string, enabled: boolean, handlers: Handlers) {
  const ref = useRef(handlers)
  useEffect(() => {
    ref.current = handlers
  })

  useEffect(() => {
    if (!enabled) return
    let stopped = false
    const beat = async () => {
      try {
        const { role } = await api.heartbeat(boardId)
        if (!stopped) ref.current.onRole(role)
      } catch (err) {
        // Network blips are ignored; the next beat retries.
        if (!stopped && err instanceof ApiError && err.status >= 400 && err.status < 500) {
          stopped = true
          ref.current.onLost(err)
        }
      }
    }
    const id = setInterval(() => void beat(), HEARTBEAT_MS)
    const leave = () => void api.leave(boardId)
    window.addEventListener('pagehide', leave)
    return () => {
      stopped = true
      clearInterval(id)
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [boardId, enabled])
}

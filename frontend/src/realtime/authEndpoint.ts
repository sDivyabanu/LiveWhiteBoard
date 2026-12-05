import { ApiError, api } from '../lib/api'
import { getIdentity } from '../lib/storage'

/** Why the backend refused to issue a Liveblocks token. */
export type DenialReason = 'not_found' | 'expired' | 'revoked' | 'link_busy' | 'unavailable' | 'forbidden'

export function denialReason(err: ApiError): DenialReason {
  if (err.code === 'link_busy') return 'link_busy'
  if (err.status === 503) return 'unavailable'
  if (err.status === 410) return err.code.includes('revok') ? 'revoked' : 'expired'
  if (err.status === 404) return 'not_found'
  return 'forbidden'
}

type AuthResult = { token: string } | { error: 'forbidden'; reason: string }

/**
 * Builds the Liveblocks auth callback. Tokens always come from our backend,
 * which decides the permissions; the secret key never reaches the browser.
 *
 * Definitive refusals (no access, expired, revoked, full, not configured)
 * are reported as "forbidden" so Liveblocks stops retrying, and passed to
 * onDenied so the page can explain what happened. Network errors are
 * rethrown so Liveblocks retries with backoff.
 */
export function makeAuthEndpoint(onDenied: (reason: DenialReason) => void) {
  return async (room?: string): Promise<AuthResult> => {
    if (!room) return { error: 'forbidden', reason: 'Room required' }
    const { name, color } = getIdentity()
    try {
      return await api.liveblocksAuth(room, name, color)
    } catch (err) {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408) {
        const reason = denialReason(err)
        onDenied(reason)
        return { error: 'forbidden', reason }
      }
      if (err instanceof ApiError && err.status === 503) {
        onDenied('unavailable')
        return { error: 'forbidden', reason: 'unavailable' }
      }
      throw err
    }
  }
}

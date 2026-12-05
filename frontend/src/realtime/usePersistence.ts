import { useEffect } from 'react'
import * as Y from 'yjs'
import { api } from '../lib/api'
import { LOCAL_ORIGIN, RESTORE_ORIGIN } from '../board/boardDoc'

export const SNAPSHOT_DEBOUNCE_MS = 3000
export const SNAPSHOT_MAX_WAIT_MS = 15000

/**
 * Schedules snapshot saves after local edits: a save runs once edits pause
 * for SNAPSHOT_DEBOUNCE_MS, and at least every SNAPSHOT_MAX_WAIT_MS while
 * edits continue. The client only *asks* for a snapshot; the server pulls
 * the authoritative document from Liveblocks, so a client can never store
 * arbitrary bytes as the board's state.
 */
export function createSnapshotScheduler(
  save: () => Promise<unknown>,
  debounceMs = SNAPSHOT_DEBOUNCE_MS,
  maxWaitMs = SNAPSHOT_MAX_WAIT_MS,
) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let firstPending: number | null = null
  let running = false
  let again = false

  const run = async () => {
    timer = null
    firstPending = null
    if (running) {
      again = true
      return
    }
    running = true
    try {
      await save()
    } catch {
      // A failed save is retried on the next change; the live document in
      // Liveblocks is unaffected.
    } finally {
      running = false
      if (again) {
        again = false
        schedule()
      }
    }
  }

  const schedule = () => {
    const now = Date.now()
    firstPending ??= now
    if (timer) clearTimeout(timer)
    const wait = Math.min(debounceMs, Math.max(0, firstPending + maxWaitMs - now))
    timer = setTimeout(() => void run(), wait)
  }

  return {
    schedule,
    /** Runs a pending save immediately (page hide). */
    flush: () => {
      if (timer) {
        clearTimeout(timer)
        void run()
      }
    },
    cancel: () => {
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}

/**
 * Restores the latest snapshot into an empty document. Liveblocks keeps
 * rooms for a long time, but if a room was lost or never received the
 * board's data (for example after a restore of the database), the latest
 * snapshot brings it back. Applying a Yjs update twice is harmless, so two
 * clients doing this at once cannot duplicate content.
 */
export async function recoverIfEmpty(boardId: string, doc: Y.Doc): Promise<boolean> {
  if (doc.getMap('objects').size > 0) return false
  const state = await api.snapshotState(boardId, 'latest')
  if (!state || doc.getMap('objects').size > 0) return false
  Y.applyUpdate(doc, state, RESTORE_ORIGIN)
  return true
}

/** Saves snapshots after this participant's edits (writers only). */
export function usePersistence(boardId: string, doc: Y.Doc | null, canWrite: boolean) {
  useEffect(() => {
    if (!doc || !canWrite) return
    const scheduler = createSnapshotScheduler(() => api.saveSnapshot(boardId, 'auto'))
    const onUpdate = (_u: Uint8Array, origin: unknown) => {
      // Remote updates are saved by the participant who made them.
      if (origin === LOCAL_ORIGIN || origin === RESTORE_ORIGIN) scheduler.schedule()
    }
    const onHide = () => scheduler.flush()
    doc.on('update', onUpdate)
    window.addEventListener('pagehide', onHide)
    return () => {
      doc.off('update', onUpdate)
      window.removeEventListener('pagehide', onHide)
      scheduler.flush()
      scheduler.cancel()
    }
  }, [boardId, doc, canWrite])
}

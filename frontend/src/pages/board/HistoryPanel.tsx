import { useCallback, useEffect, useState } from 'react'
import { Alert, Spinner } from '../../components/ui'
import { shapesFromUpdate, type BoardDoc } from '../../board/boardDoc'
import { api, errorMessage } from '../../lib/api'
import { describeActivity } from '../../lib/activity'
import { formatRelative } from '../../lib/format'
import type { Activity, Snapshot } from '../../lib/types'

const KIND_LABEL: Record<Snapshot['kind'], string> = {
  auto: 'Autosave',
  manual: 'Saved version',
  restore: 'Restore point',
}

function formatSize(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`
}

/**
 * Version history (snapshots) with restore, and the board's activity log.
 * Restoring rewrites the shared document to the old version for everyone;
 * a restore point of the current state is saved first, so it can be undone.
 */
export function HistoryPanel({
  boardId,
  bd,
  canWrite,
  onClose,
}: {
  boardId: string
  bd: BoardDoc
  canWrite: boolean
  onClose: () => void
}) {
  const [tab, setTab] = useState<'versions' | 'activity'>('versions')
  const [snapshots, setSnapshots] = useState<Snapshot[] | null>(null)
  const [activity, setActivity] = useState<Activity[] | null>(null)
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const fetchList = useCallback(
    () =>
      api.listSnapshots(boardId).catch((err: unknown) => {
        setError(errorMessage(err))
        return []
      }),
    [boardId],
  )
  const load = useCallback(async () => setSnapshots(await fetchList()), [fetchList])

  useEffect(() => {
    let cancelled = false
    fetchList().then((list) => {
      if (!cancelled) setSnapshots(list)
    })
    return () => {
      cancelled = true
    }
  }, [fetchList])

  useEffect(() => {
    if (tab !== 'activity' || activity) return
    api
      .activity(boardId)
      .then(setActivity)
      .catch((err: unknown) => {
        setError(errorMessage(err))
        setActivity([])
      })
  }, [tab, activity, boardId])

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      await load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const saveVersion = () =>
    run(async () => {
      await api.saveSnapshot(boardId, 'manual', label.trim())
      setLabel('')
    })

  const restore = (s: Snapshot) => {
    if (
      !window.confirm(
        `Restore the version from ${formatRelative(s.createdAt)}? Everyone on the board will see it.`,
      )
    )
      return
    void run(async () => {
      const state = await api.snapshotState(boardId, s.id)
      if (!state) throw new Error('This version is no longer available.')
      const shapes = shapesFromUpdate(state)
      await api.saveSnapshot(boardId, 'restore', 'Before restore')
      bd.replaceAll(shapes)
      bd.checkpoint()
    })
  }

  return (
    <aside
      className="card absolute top-20 right-3 bottom-16 z-40 flex w-80 max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden"
      aria-label="History"
    >
      <div className="flex items-center gap-1 border-b border-slate-100 p-2">
        {(['versions', 'activity'] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tab === t}
            className={`rounded-md px-3 py-1.5 text-sm ${tab === t ? 'bg-slate-100 font-medium' : 'text-slate-600 hover:bg-slate-50'}`}
            onClick={() => setTab(t)}
          >
            {t === 'versions' ? 'Versions' : 'Activity'}
          </button>
        ))}
        <button
          type="button"
          className="btn-ghost ml-auto px-2 py-1"
          aria-label="Close history"
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-3 text-sm">
        {error && <Alert>{error}</Alert>}
        {tab === 'versions' ? (
          <>
            {canWrite && (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  void saveVersion()
                }}
              >
                <input
                  className="input py-1.5"
                  aria-label="Version name"
                  placeholder="Name this version"
                  maxLength={80}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                />
                <button type="submit" className="btn-secondary shrink-0 px-3 py-1.5" disabled={busy}>
                  Save
                </button>
              </form>
            )}
            {snapshots === null ? (
              <Spinner label="Loading versions" />
            ) : snapshots.length === 0 ? (
              <p className="text-slate-500">No versions yet. They are saved automatically as you draw.</p>
            ) : (
              <ul className="space-y-1.5">
                {snapshots.map((s) => (
                  <li key={s.id} className="rounded-lg border border-slate-200 px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{s.label || KIND_LABEL[s.kind]}</span>
                      <span
                        className="ml-auto text-xs text-slate-500"
                        title={new Date(s.createdAt).toLocaleString()}
                      >
                        {formatRelative(s.createdAt)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                      {s.label ? KIND_LABEL[s.kind] : null}
                      {s.createdBy && <span>by {s.createdBy}</span>}
                      <span>{formatSize(s.sizeBytes)}</span>
                      {canWrite && (
                        <button
                          type="button"
                          className="ml-auto text-brand-700 hover:underline disabled:opacity-50"
                          disabled={busy}
                          onClick={() => restore(s)}
                        >
                          Restore
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : activity === null ? (
          <Spinner label="Loading activity" />
        ) : activity.length === 0 ? (
          <p className="text-slate-500">No activity yet.</p>
        ) : (
          <ul className="space-y-2">
            {activity.map((a) => (
              <li key={a.id} className="flex gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500" />
                <div>
                  <div>
                    <span className="font-medium">{a.actorName}</span> {describeActivity(a)}
                  </div>
                  <div className="text-xs text-slate-500">{formatRelative(a.createdAt)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  )
}

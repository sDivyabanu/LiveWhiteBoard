import { useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { AppHeader } from '../components/AppHeader'
import { Alert, FullPageSpinner, Spinner } from '../components/ui'
import { api, errorMessage } from '../lib/api'
import { formatRelative } from '../lib/format'
import { forgetBoard, getRecentBoards } from '../lib/storage'
import type { Board } from '../lib/types'
import { useCreateBoard } from '../lib/useCreateBoard'
import { useSession } from '../stores/session'

const ROLE_LABEL = { owner: 'Owner', write: 'Can edit', read: 'View only' } as const

function BoardCard({ board, onChanged }: { board: Board; onChanged: () => void }) {
  const [renaming, setRenaming] = useState(false)
  const [title, setTitle] = useState(board.title)
  const [error, setError] = useState<string | null>(null)
  const owner = board.role === 'owner'

  const rename = async () => {
    setRenaming(false)
    const t = title.trim()
    if (!t || t === board.title) {
      setTitle(board.title)
      return
    }
    try {
      await api.renameBoard(board.id, t)
      onChanged()
    } catch (err) {
      setTitle(board.title)
      setError(errorMessage(err))
    }
  }

  const remove = async () => {
    if (!window.confirm(`Delete “${board.title}”? This removes it for everyone and cannot be undone.`)) return
    try {
      await api.deleteBoard(board.id)
      forgetBoard(board.id)
      onChanged()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <li className="card flex flex-col p-4">
      {renaming ? (
        <input
          className="input"
          aria-label="Board title"
          autoFocus
          maxLength={120}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => void rename()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              setTitle(board.title)
              setRenaming(false)
            }
          }}
        />
      ) : (
        <Link to={`/b/${board.id}`} className="truncate font-semibold text-slate-900 hover:text-brand-700">
          {board.title}
        </Link>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">{ROLE_LABEL[board.role]}</span>
        {board.persistence === 'temporary' && (
          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">Temporary</span>
        )}
        {!owner && board.ownerName && <span>by {board.ownerName}</span>}
        <span>Updated {formatRelative(board.lastActivityAt || board.updatedAt)}</span>
      </div>
      {error && (
        <div className="mt-2">
          <Alert>{error}</Alert>
        </div>
      )}
      <div className="mt-4 flex gap-2">
        <Link to={`/b/${board.id}`} className="btn-primary px-3 py-1.5 text-sm">
          Open
        </Link>
        {owner && (
          <>
            <button type="button" className="btn-ghost px-3 py-1.5 text-sm" onClick={() => setRenaming(true)}>
              Rename
            </button>
            <button
              type="button"
              className="btn-ghost ml-auto px-3 py-1.5 text-sm text-rose-700"
              onClick={() => void remove()}
            >
              Delete
            </button>
          </>
        )}
      </div>
    </li>
  )
}

/** The signed-in user's boards: their own and those shared with them. */
export default function Dashboard() {
  const { user, loading } = useSession()
  const { create, creating, error: createError } = useCreateBoard()
  const [query, setQuery] = useState('')
  const [boards, setBoards] = useState<Board[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [recent] = useState(getRecentBoards)

  useEffect(() => {
    if (!user) return
    let cancelled = false
    const t = setTimeout(
      () => {
        api
          .listBoards(query.trim())
          .then((list) => {
            if (!cancelled) {
              setBoards(list)
              setError(null)
            }
          })
          .catch((err: unknown) => {
            if (!cancelled) setError(errorMessage(err))
          })
      },
      query ? 250 : 0,
    )
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [user, query, version])

  if (loading) return <FullPageSpinner />
  if (!user) return <Navigate to="/login?next=/dashboard" replace />

  const accountIds = new Set(boards?.map((b) => b.id))
  const deviceOnly = recent.filter((r) => !accountIds.has(r.id))

  return (
    <div className="min-h-full">
      <AppHeader />
      <main className="mx-auto max-w-6xl px-4 py-8">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="mr-auto text-2xl font-bold">Your boards</h1>
          <input
            type="search"
            className="input w-64"
            placeholder="Search boards"
            aria-label="Search boards"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="button" className="btn-primary" disabled={creating} onClick={() => void create()}>
            {creating ? 'Creating…' : 'New board'}
          </button>
        </div>
        {(error || createError) && (
          <div className="mt-4">
            <Alert>{error ?? createError}</Alert>
          </div>
        )}

        <section className="mt-6" aria-label="Boards">
          {boards === null ? (
            <Spinner label="Loading boards" />
          ) : boards.length === 0 ? (
            <div className="card p-10 text-center">
              <p className="font-medium">{query ? 'No boards match your search.' : 'No boards yet.'}</p>
              {!query && (
                <p className="mt-1 text-sm text-slate-500">
                  Create a board, or open a board you made as a guest and choose “Save board”.
                </p>
              )}
            </div>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {boards.map((b) => (
                <BoardCard key={`${b.id}:${b.title}`} board={b} onChanged={() => setVersion((v) => v + 1)} />
              ))}
            </ul>
          )}
        </section>

        {!query && deviceOnly.length > 0 && (
          <section className="mt-10" aria-labelledby="device-boards">
            <h2 id="device-boards" className="text-lg font-semibold">
              Opened on this device
            </h2>
            <p className="text-sm text-slate-500">
              Boards you opened here that are not in your account. Open one you own and choose “Save board” to
              keep it.
            </p>
            <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
              {deviceOnly.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <Link to={`/b/${r.id}`} className="flex-1 truncate font-medium hover:text-brand-700">
                    {r.title}
                  </Link>
                  <span className="text-xs text-slate-500">opened {formatRelative(r.openedAt)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  )
}

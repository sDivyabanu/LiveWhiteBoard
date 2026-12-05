import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Alert, Modal, Spinner } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { formatRelative } from '../../lib/format'
import type { Board, Member, Permission } from '../../lib/types'

/**
 * People with access to a saved board: collaborators added by email and
 * people who joined through share links. The owner can remove anyone and
 * transfer ownership to another account.
 */
export function MembersDialog({
  board,
  onClose,
  onTransferred,
}: {
  board: Board
  onClose: () => void
  onTransferred: (b: Board) => void
}) {
  const [members, setMembers] = useState<Member[] | null>(null)
  const [email, setEmail] = useState('')
  const [permission, setPermission] = useState<Permission>('write')
  const [transferTo, setTransferTo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const fetchList = useCallback(
    () =>
      api.members(board.id).catch((err: unknown) => {
        setError(errorMessage(err))
        return []
      }),
    [board.id],
  )
  const load = useCallback(async () => setMembers(await fetchList()), [fetchList])

  useEffect(() => {
    let cancelled = false
    fetchList().then((list) => {
      if (!cancelled) setMembers(list)
    })
    return () => {
      cancelled = true
    }
  }, [fetchList])

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      await load()
      return true
    } catch (err) {
      setError(errorMessage(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (await run(() => api.addCollaborator(board.id, email.trim(), permission))) setEmail('')
  }

  const transfer = async (e: FormEvent) => {
    e.preventDefault()
    const to = transferTo.trim()
    if (
      !to ||
      !window.confirm(`Transfer ownership to ${to}? You will keep edit access but no longer own the board.`)
    )
      return
    setBusy(true)
    setError(null)
    try {
      const { board: updated } = await api.transferOwnership(board.id, to)
      onTransferred(updated)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="People" onClose={onClose} wide>
      <div className="space-y-5">
        {error && <Alert>{error}</Alert>}
        <form onSubmit={(e) => void add(e)} className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1">
            <label className="label" htmlFor="collab-email">
              Add a collaborator by email
            </label>
            <input
              id="collab-email"
              type="email"
              required
              className="input"
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <select
            aria-label="Collaborator access"
            className="input w-32"
            value={permission}
            onChange={(e) => setPermission(e.target.value as Permission)}
          >
            <option value="write">Can edit</option>
            <option value="read">View only</option>
          </select>
          <button type="submit" className="btn-primary" disabled={busy}>
            Add
          </button>
        </form>
        <p className="-mt-3 text-xs text-slate-500">
          The person needs a LiveWhiteBoard account with that email.
        </p>

        <section aria-labelledby="members-heading">
          <h3 id="members-heading" className="mb-2 text-sm font-semibold">
            Who has access
          </h3>
          {members === null ? (
            <Spinner label="Loading people" />
          ) : members.length === 0 ? (
            <p className="text-sm text-slate-500">Only you. Add collaborators or share a link.</p>
          ) : (
            <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
              {members.map((m) => (
                <li key={m.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{m.displayName}</div>
                    <div className="truncate text-xs text-slate-500">
                      {m.email ?? (m.kind === 'link' ? 'Joined with a share link' : '')} · active{' '}
                      {formatRelative(m.lastSeenAt)}
                    </div>
                  </div>
                  <span className="text-xs text-slate-600">
                    {m.permission === 'write' ? 'Can edit' : 'View only'}
                  </span>
                  <button
                    type="button"
                    className="btn-ghost px-2 py-1 text-xs text-rose-700"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`Remove ${m.displayName}'s access?`))
                        void run(() => api.removeMember(board.id, m.id))
                    }}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <form onSubmit={(e) => void transfer(e)} className="space-y-2 border-t border-slate-100 pt-4">
          <label className="label" htmlFor="transfer-email">
            Transfer ownership
          </label>
          <div className="flex gap-2">
            <input
              id="transfer-email"
              type="email"
              className="input"
              placeholder="New owner's email"
              value={transferTo}
              onChange={(e) => setTransferTo(e.target.value)}
            />
            <button type="submit" className="btn-danger shrink-0" disabled={busy || !transferTo.trim()}>
              Transfer
            </button>
          </div>
        </form>
      </div>
    </Modal>
  )
}

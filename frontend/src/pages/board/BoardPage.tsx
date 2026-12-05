import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Alert, FullPageSpinner, Logo } from '../../components/ui'
import { ApiError, api, errorMessage } from '../../lib/api'
import { formatRelative } from '../../lib/format'
import { getRecoveryKey, rememberBoard, setRecoveryKey } from '../../lib/storage'
import type { Board, Role } from '../../lib/types'
import { BoardRoom } from '../../realtime/BoardRoom'
import { ConnectionStatus, Participants } from '../../realtime/Participants'
import { useSession } from '../../stores/session'
import { BoardTitle } from './BoardTitle'
import { HistoryPanel } from './HistoryPanel'
import { MembersDialog } from './MembersDialog'
import { OwnerKeyDialog } from './OwnerKeyDialog'
import { ShareDialog } from './ShareDialog'

type LoadState = { kind: 'loading' } | { kind: 'ready'; board: Board } | { kind: 'error'; err: unknown }

/** Remounts the board view when the board id changes, resetting all state. */
export default function BoardPage() {
  const { id = '' } = useParams()
  return <BoardView key={id} id={id} />
}

function BoardView({ id }: { id: string }) {
  const navigate = useNavigate()
  const user = useSession((s) => s.user)
  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  const [lost, setLost] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'key' | 'share' | 'people' | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    api
      .getBoard(id)
      .then((board) => {
        if (cancelled) return
        setState({ kind: 'ready', board })
        rememberBoard(board)
        document.title = `${board.title} · LiveWhiteBoard`
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ kind: 'error', err })
      })
    return () => {
      cancelled = true
      document.title = 'LiveWhiteBoard'
    }
  }, [id])

  const setBoard = useCallback((board: Board) => setState({ kind: 'ready', board }), [])
  const onAccessLost = useCallback((err: ApiError) => setLost(err.message), [])
  const onRoleChange = useCallback(
    (role: Role) =>
      setState((s) =>
        s.kind === 'ready' && s.board.role !== role ? { kind: 'ready', board: { ...s.board, role } } : s,
      ),
    [],
  )

  if (state.kind === 'loading') return <FullPageSpinner label="Opening board" />
  if (state.kind === 'error' || lost) {
    const notFound = state.kind === 'error' && state.err instanceof ApiError && state.err.status === 404
    return (
      <div className="flex min-h-full items-center justify-center p-6">
        <div className="card max-w-md p-6 text-center" role="alert">
          <h1 className="text-lg font-semibold">
            {lost
              ? 'You no longer have access'
              : notFound
                ? 'Board not available'
                : 'Could not open the board'}
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            {lost ??
              (notFound
                ? 'This board does not exist, has expired, or you do not have access. If someone shared it with you, open their share link.'
                : errorMessage(state.kind === 'error' ? state.err : null))}
          </p>
          <Link to="/" className="btn-primary mt-5">
            Go home
          </Link>
        </div>
      </div>
    )
  }

  const board = state.board
  const isOwner = board.role === 'owner'
  const temporary = board.persistence === 'temporary'

  const saveBoard = async () => {
    if (!user) {
      navigate(`/register?claim=${encodeURIComponent(board.id)}`)
      return
    }
    setSaving(true)
    setNotice(null)
    try {
      setBoard(await api.claimBoard(board.id, getRecoveryKey(board.id) ?? undefined))
      setRecoveryKey(board.id, null)
      setNotice({ kind: 'success', text: 'Saved to your account. This board no longer expires.' })
    } catch (err) {
      setNotice({ kind: 'error', text: errorMessage(err) })
    } finally {
      setSaving(false)
    }
  }

  const header = (
    <div className="card flex items-center gap-2 px-2 py-1">
      <Logo compact />
      <span className="h-5 w-px bg-slate-200" />
      <BoardTitle board={board} onRenamed={setBoard} />
      {temporary && board.expiresAt && (
        <span
          className="hidden rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800 md:inline"
          title="Temporary boards are deleted after a period without activity. Save the board to keep it."
        >
          Temporary · expires {formatRelative(board.expiresAt)}
        </span>
      )}
    </div>
  )

  const actions = (
    <>
      <ConnectionStatus />
      <Participants />
      <button
        type="button"
        className="btn-secondary max-sm:hidden"
        aria-pressed={historyOpen}
        onClick={() => setHistoryOpen((o) => !o)}
      >
        History
      </button>
      {isOwner && temporary && !user && (
        <button type="button" className="btn-secondary max-sm:hidden" onClick={() => setDialog('key')}>
          Owner key
        </button>
      )}
      {isOwner && !temporary && user && (
        <button type="button" className="btn-secondary max-sm:hidden" onClick={() => setDialog('people')}>
          People
        </button>
      )}
      {isOwner && (
        <button type="button" className="btn-primary" onClick={() => setDialog('share')}>
          Share
        </button>
      )}
      {isOwner && temporary && (
        <button type="button" className="btn-secondary" disabled={saving} onClick={() => void saveBoard()}>
          {saving ? 'Saving…' : 'Save board'}
        </button>
      )}
    </>
  )

  return (
    <div className="h-full w-full">
      <BoardRoom
        boardId={board.id}
        title={board.title}
        header={header}
        actions={actions}
        onAccessLost={onAccessLost}
        onRoleChange={onRoleChange}
        renderPanel={({ bd, canWrite }) =>
          historyOpen && (
            <HistoryPanel
              boardId={board.id}
              bd={bd}
              canWrite={canWrite}
              onClose={() => setHistoryOpen(false)}
            />
          )
        }
      />
      {notice && (
        <div className="fixed top-16 right-3 z-50 w-72">
          <Alert kind={notice.kind}>
            {notice.text}{' '}
            <button type="button" className="underline" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </Alert>
        </div>
      )}
      {dialog === 'key' && <OwnerKeyDialog boardId={board.id} onClose={() => setDialog(null)} />}
      {dialog === 'share' && <ShareDialog board={board} signedIn={!!user} onClose={() => setDialog(null)} />}
      {dialog === 'people' && (
        <MembersDialog board={board} onClose={() => setDialog(null)} onTransferred={setBoard} />
      )}
    </div>
  )
}

import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AppHeader } from '../components/AppHeader'
import { Alert, FullPageSpinner } from '../components/ui'
import { ApiError, api, errorMessage } from '../lib/api'
import { getIdentity, rememberBoard, setIdentity } from '../lib/storage'
import type { Inspection } from '../lib/types'
import { useSession } from '../stores/session'

/** /s/:token — joins a board through a share link, no account needed. */
export default function JoinPage() {
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const user = useSession((s) => s.user)
  const [info, setInfo] = useState<Inspection | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [name, setName] = useState(() => getIdentity().name)
  const [busy, setBusy] = useState(false)

  async function join(pw?: string) {
    setBusy(true)
    setError(null)
    try {
      const r = await api.redeemLink(token, pw)
      if (!user) setIdentity({ ...getIdentity(), name })
      rememberBoard({ id: r.boardId, title: info?.boardTitle ?? 'Shared board' })
      // replace: keep the share token out of the back-button history.
      navigate(`/b/${r.boardId}`, { replace: true })
    } catch (err) {
      setBusy(false)
      if (
        err instanceof ApiError &&
        (err.code === 'link_revoked' || err.code === 'link_expired' || err.code === 'link_full')
      ) {
        setFatal(err.message)
      } else setError(errorMessage(err))
    }
  }

  useEffect(() => {
    let cancelled = false
    api
      .inspectLink(token)
      .then((i) => {
        if (cancelled) return
        setInfo(i)
      })
      .catch((err) => !cancelled && setFatal(errorMessage(err)))
    return () => {
      cancelled = true
    }
  }, [token])

  if (fatal) {
    return (
      <div className="min-h-full">
        <AppHeader />
        <main className="mx-auto max-w-md px-4 py-16 text-center">
          <div className="card p-8">
            <h1 className="text-xl font-semibold">Can’t open this board</h1>
            <p className="mt-2 text-slate-600">{fatal}</p>
            <Link to="/" className="btn-primary mt-6">
              Create your own whiteboard
            </Link>
          </div>
        </main>
      </div>
    )
  }
  if (!info) return <FullPageSpinner label="Checking link…" />

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!user && !name.trim()) {
      setError('Enter your name so others know who you are.')
      return
    }
    void join(info.requiresPassword && !info.alreadyMember ? password : undefined)
  }

  return (
    <div className="min-h-full">
      <AppHeader />
      <main className="mx-auto max-w-md px-4 py-16">
        <form className="card space-y-4 p-8" onSubmit={onSubmit}>
          <div>
            <p className="text-sm text-slate-500">You’ve been invited to</p>
            <h1 className="text-2xl font-bold">{info.boardTitle}</h1>
            <p className="mt-1 text-sm text-slate-600">
              {info.permission === 'write'
                ? 'You can edit this board.'
                : 'You can view this board (read only).'}
            </p>
          </div>
          {!user && (
            <div>
              <label htmlFor="join-name" className="label">
                Your name
              </label>
              <input
                id="join-name"
                className="input"
                value={name}
                maxLength={40}
                placeholder="e.g. Alex"
                autoComplete="nickname"
                required
                onChange={(e) => setName(e.target.value)}
              />
              <p className="mt-1 text-xs text-slate-500">Shown next to your cursor. No account needed.</p>
            </div>
          )}
          {info.requiresPassword && !info.alreadyMember && (
            <div>
              <label htmlFor="join-password" className="label">
                Link password
              </label>
              <input
                id="join-password"
                type="password"
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
          )}
          {error && <Alert>{error}</Alert>}
          <button className="btn-primary w-full" type="submit" disabled={busy}>
            {busy ? 'Joining…' : 'Join board'}
          </button>
        </form>
      </main>
    </div>
  )
}

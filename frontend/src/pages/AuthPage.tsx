import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AppHeader } from '../components/AppHeader'
import { Alert } from '../components/ui'
import { api, errorMessage } from '../lib/api'
import { getRecoveryKey, setRecoveryKey } from '../lib/storage'
import { safeNext } from '../lib/redirect'
import { useSession } from '../stores/session'

export default function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { login, register } = useSession()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // ?claim=<boardId>: the guest chose "Save my board" in the editor.
  const claim = params.get('claim')
  const next = safeNext(params.get('next') ?? (claim ? `/b/${claim}` : null))
  const isRegister = mode === 'register'

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (isRegister && password.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }
    setBusy(true)
    try {
      if (isRegister) await register(email, password, name)
      else await login(email, password)
      if (claim) {
        try {
          await api.claimBoard(claim, getRecoveryKey(claim) ?? undefined)
          setRecoveryKey(claim, null)
        } catch (err) {
          setBusy(false)
          setError(`Signed in, but the board could not be saved: ${errorMessage(err)}`)
          return
        }
      }
      navigate(next, { replace: true })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-full">
      <AppHeader />
      <main className="mx-auto max-w-md px-4 py-16">
        <div className="card p-8">
          <h1 className="text-2xl font-bold">{isRegister ? 'Create your free account' : 'Welcome back'}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {claim
              ? 'Your board will be saved to your account permanently.'
              : isRegister
                ? 'Save boards forever, manage sharing links and see version history.'
                : 'Sign in to see your saved boards.'}
          </p>
          <form className="mt-6 space-y-4" onSubmit={onSubmit} noValidate={false}>
            {isRegister && (
              <div>
                <label className="label" htmlFor="name">
                  Display name
                </label>
                <input
                  id="name"
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={60}
                  required
                  autoComplete="name"
                />
              </div>
            )}
            <div>
              <label className="label" htmlFor="email">
                Email
              </label>
              <input
                id="email"
                type="email"
                className="input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>
            <div>
              <label className="label" htmlFor="password">
                Password
              </label>
              <input
                id="password"
                type="password"
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={isRegister ? 8 : undefined}
                maxLength={72}
                autoComplete={isRegister ? 'new-password' : 'current-password'}
              />
              {isRegister && <p className="mt-1 text-xs text-slate-500">At least 8 characters.</p>}
            </div>
            {error && <Alert>{error}</Alert>}
            <button type="submit" className="btn-primary w-full" disabled={busy}>
              {busy
                ? 'Please wait…'
                : isRegister
                  ? claim
                    ? 'Sign up and save board'
                    : 'Sign up'
                  : 'Sign in'}
            </button>
          </form>
          <p className="mt-6 text-center text-sm text-slate-600">
            {isRegister ? 'Already have an account? ' : 'New to LiveWhiteBoard? '}
            <Link
              className="font-medium text-brand-600 hover:underline"
              to={(isRegister ? '/login' : '/register') + (params.toString() ? `?${params}` : '')}
            >
              {isRegister ? 'Sign in' : 'Create an account'}
            </Link>
          </p>
          <p className="mt-2 text-center text-xs text-slate-500">
            No account needed to draw —{' '}
            <Link to="/" className="underline">
              start a guest board
            </Link>
            .
          </p>
        </div>
      </main>
    </div>
  )
}

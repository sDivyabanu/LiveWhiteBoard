import { Link, useNavigate } from 'react-router-dom'
import { useSession } from '../stores/session'
import { Logo } from './ui'

export function AppHeader() {
  const { user, loading, logout } = useSession()
  const navigate = useNavigate()
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
        <Logo />
        <nav className="flex items-center gap-2" aria-label="Account">
          {loading ? null : user ? (
            <>
              <Link to="/dashboard" className="btn-ghost">
                Dashboard
              </Link>
              <span className="hidden text-sm text-slate-500 sm:inline">{user.displayName}</span>
              <button
                className="btn-secondary"
                onClick={async () => {
                  await logout()
                  navigate('/')
                }}
              >
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link to="/login" className="btn-ghost">
                Sign in
              </Link>
              <Link to="/register" className="btn-secondary">
                Sign up
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  )
}

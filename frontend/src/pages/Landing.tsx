import { Link } from 'react-router-dom'
import { AppHeader } from '../components/AppHeader'
import { Alert } from '../components/ui'
import { getRecentBoards } from '../lib/storage'
import { useCreateBoard } from '../lib/useCreateBoard'
import { useSession } from '../stores/session'

const features = [
  {
    title: 'Start in one click',
    body: 'No sign-up, no setup. Create a board and start drawing immediately.',
    icon: '⚡',
  },
  {
    title: 'Real-time together',
    body: 'Share a link. Everyone sees every stroke, sticky note and cursor live.',
    icon: '👥',
  },
  {
    title: 'Edit or view only',
    body: 'Choose whether friends can edit or just watch. Permissions are enforced on the server.',
    icon: '🔒',
  },
  {
    title: 'Keep what matters',
    body: 'Guest boards last 24 hours. Create a free account to save boards forever, with version history.',
    icon: '💾',
  },
]

function BoardPreview() {
  return (
    <div className="card relative overflow-hidden p-0" aria-hidden="true">
      <div className="flex items-center gap-1.5 border-b border-slate-100 px-4 py-2.5">
        <span className="h-3 w-3 rounded-full bg-rose-400" />
        <span className="h-3 w-3 rounded-full bg-amber-400" />
        <span className="h-3 w-3 rounded-full bg-emerald-400" />
        <span className="ml-3 text-xs text-slate-400">Sprint planning · 3 online</span>
        <span className="ml-auto flex -space-x-2">
          {['#2563eb', '#e11d48', '#16a34a'].map((c) => (
            <span key={c} className="h-6 w-6 rounded-full border-2 border-white" style={{ background: c }} />
          ))}
        </span>
      </div>
      <svg
        viewBox="0 0 560 330"
        className="block w-full bg-[radial-gradient(#e2e8f0_1px,transparent_1px)] [background-size:18px_18px]"
      >
        <rect x="40" y="40" width="150" height="110" rx="6" fill="#fef08a" />
        <text x="56" y="74" fontSize="15" fill="#713f12" fontFamily="sans-serif">
          Ship v1 🚀
        </text>
        <text x="56" y="98" fontSize="13" fill="#854d0e" fontFamily="sans-serif">
          • Guest boards
        </text>
        <text x="56" y="118" fontSize="13" fill="#854d0e" fontFamily="sans-serif">
          • Live cursors
        </text>
        <rect x="250" y="60" width="130" height="80" rx="10" fill="none" stroke="#4f46e5" strokeWidth="4" />
        <path d="M190 95 L245 98" stroke="#0f172a" strokeWidth="3" markerEnd="url(#arrow)" />
        <ellipse cx="470" cy="100" rx="55" ry="40" fill="#bbf7d0" stroke="#16a34a" strokeWidth="3" />
        <path
          d="M70 240 C 120 190, 170 290, 220 230 S 320 200, 360 250"
          fill="none"
          stroke="#e11d48"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <defs>
          <marker
            id="arrow"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M0 0 L10 5 L0 10 z" fill="#0f172a" />
          </marker>
        </defs>
        <g transform="translate(372 246)">
          <path d="M0 0 L0 18 L5 13 L9 22 L12 20 L8 12 L15 12 Z" fill="#e11d48" stroke="#fff" />
          <rect x="14" y="18" width="54" height="20" rx="6" fill="#e11d48" />
          <text x="22" y="32" fontSize="11" fill="#fff" fontFamily="sans-serif">
            Priya
          </text>
        </g>
        <g transform="translate(430 160)">
          <path d="M0 0 L0 18 L5 13 L9 22 L12 20 L8 12 L15 12 Z" fill="#2563eb" stroke="#fff" />
          <rect x="14" y="18" width="50" height="20" rx="6" fill="#2563eb" />
          <text x="22" y="32" fontSize="11" fill="#fff" fontFamily="sans-serif">
            Alex
          </text>
        </g>
      </svg>
    </div>
  )
}

export default function Landing() {
  const { create, creating, error } = useCreateBoard()
  const user = useSession((s) => s.user)
  const recent = getRecentBoards()

  return (
    <div className="min-h-full bg-gradient-to-b from-brand-50 via-white to-white">
      <AppHeader />
      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 lg:grid-cols-2 lg:py-24">
          <div>
            <p className="mb-4 inline-flex rounded-full bg-brand-100 px-3 py-1 text-xs font-semibold text-brand-700">
              Free · No account needed
            </p>
            <h1 className="text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">LiveWhiteBoard</h1>
            <p className="mt-3 text-2xl font-semibold text-brand-600">Draw. Share. Collaborate.</p>
            <p className="mt-5 max-w-lg text-lg text-slate-600">
              A real-time collaborative whiteboard. Sketch ideas, add sticky notes, and share one link —
              friends join instantly without creating an account.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button
                className="btn-primary px-6 py-3 text-base"
                onClick={() => create()}
                disabled={creating}
              >
                {creating ? 'Creating…' : 'Create whiteboard'}
              </button>
              {user ? (
                <Link to="/dashboard" className="btn-secondary px-6 py-3 text-base">
                  My boards
                </Link>
              ) : (
                <Link to="/register" className="btn-secondary px-6 py-3 text-base">
                  Sign up to save boards
                </Link>
              )}
            </div>
            {error && (
              <div className="mt-4 max-w-md">
                <Alert>{error}</Alert>
              </div>
            )}
            {!user && recent.length > 0 && (
              <div className="mt-8">
                <h2 className="text-sm font-semibold text-slate-700">Your recent boards in this browser</h2>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {recent.slice(0, 5).map((b) => (
                    <li key={b.id}>
                      <Link to={`/b/${b.id}`} className="btn-secondary py-1.5 text-xs">
                        {b.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <BoardPreview />
        </section>

        <section className="border-t border-slate-100 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 className="text-center text-2xl font-bold">Collaboration without the friction</h2>
            <p className="mx-auto mt-2 max-w-2xl text-center text-slate-600">
              Every change syncs instantly through a conflict-free shared document, so two people can edit the
              same board at the same time without overwriting each other.
            </p>
            <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {features.map((f) => (
                <div key={f.title} className="card p-5">
                  <div className="text-2xl" aria-hidden="true">
                    {f.icon}
                  </div>
                  <h3 className="mt-3 font-semibold">{f.title}</h3>
                  <p className="mt-1 text-sm text-slate-600">{f.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
      <footer className="border-t border-slate-100 py-8 text-center text-sm text-slate-500">
        LiveWhiteBoard · Draw. Share. Collaborate.
      </footer>
    </div>
  )
}

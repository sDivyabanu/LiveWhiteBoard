import { Link } from 'react-router-dom'
import { AppHeader } from '../components/AppHeader'

export default function NotFound() {
  return (
    <div className="min-h-full">
      <AppHeader />
      <main className="mx-auto max-w-md px-4 py-24 text-center">
        <h1 className="text-3xl font-bold">Page not found</h1>
        <p className="mt-2 text-slate-600">The page you’re looking for doesn’t exist.</p>
        <Link to="/" className="btn-primary mt-6">
          Go home
        </Link>
      </main>
    </div>
  )
}

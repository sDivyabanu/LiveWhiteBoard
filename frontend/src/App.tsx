import { Suspense, lazy, useEffect } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { FullPageSpinner } from './components/ui'
import AuthPage from './pages/AuthPage'
import Dashboard from './pages/Dashboard'
import JoinPage from './pages/JoinPage'
import Landing from './pages/Landing'
import NotFound from './pages/NotFound'
import { useSession } from './stores/session'

// The editor (Konva, Yjs, Liveblocks) is loaded only when a board is opened.
const BoardPage = lazy(() => import('./pages/board/BoardPage'))

export function AppRoutes() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/register" element={<AuthPage mode="register" />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/b/:id" element={<BoardPage />} />
        <Route path="/s/:token" element={<JoinPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  )
}

export function App() {
  const refresh = useSession((s) => s.refresh)
  useEffect(() => {
    void refresh()
  }, [refresh])
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  )
}

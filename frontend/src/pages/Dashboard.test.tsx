import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSession } from '../stores/session'
import { mockFetch, renderAt } from '../test/utils'
import Dashboard from './Dashboard'

const user = { id: 'u1', email: 'a@example.com', displayName: 'Ann', createdAt: '' }
const boards = [
  {
    id: 'aaaaaaaaaaaa',
    title: 'Roadmap',
    persistence: 'permanent',
    role: 'owner',
    createdAt: '',
    updatedAt: new Date().toISOString(),
    lastActivityAt: new Date().toISOString(),
    expiresAt: null,
  },
  {
    id: 'bbbbbbbbbbbb',
    title: 'Shared sketch',
    persistence: 'permanent',
    role: 'read',
    ownerName: 'Bo',
    createdAt: '',
    updatedAt: new Date().toISOString(),
    lastActivityAt: new Date().toISOString(),
    expiresAt: null,
  },
]

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  useSession.setState({ user: null, loading: false })
})

describe('Dashboard', () => {
  it('redirects guests to sign in', () => {
    useSession.setState({ user: null, loading: false })
    renderAt('/dashboard', { '/dashboard': <Dashboard /> })
    expect(screen.getByTestId('location')).toBeInTheDocument()
  })

  it('lists owned and shared boards with owner-only actions', async () => {
    useSession.setState({ user, loading: false })
    mockFetch([{ path: '/api/boards', body: { boards } }])
    renderAt('/dashboard', { '/dashboard': <Dashboard /> })
    expect(await screen.findByRole('link', { name: 'Roadmap' })).toHaveAttribute('href', '/b/aaaaaaaaaaaa')
    expect(screen.getByText('View only')).toBeInTheDocument()
    expect(screen.getByText('by Bo')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(1)
  })

  it('shows an empty state', async () => {
    useSession.setState({ user, loading: false })
    mockFetch([{ path: '/api/boards', body: { boards: [] } }])
    renderAt('/dashboard', { '/dashboard': <Dashboard /> })
    expect(await screen.findByText('No boards yet.')).toBeInTheDocument()
  })

  it('deletes a board after confirmation and reloads', async () => {
    useSession.setState({ user, loading: false })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const calls = mockFetch([
      { path: '/api/boards', body: { boards } },
      { method: 'DELETE', path: '/api/boards/aaaaaaaaaaaa', status: 204 },
    ])
    renderAt('/dashboard', { '/dashboard': <Dashboard /> })
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'GET' && c.url.endsWith('/api/boards'))).toHaveLength(2),
    )
    expect(calls.some((c) => c.method === 'DELETE')).toBe(true)
  })
})

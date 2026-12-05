import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getRecoveryKey } from '../lib/storage'
import { useSession } from '../stores/session'
import { mockFetch, renderAt } from '../test/utils'
import { safeNext } from '../lib/redirect'
import AuthPage from './AuthPage'
import JoinPage from './JoinPage'
import Landing from './Landing'

afterEach(() => {
  vi.unstubAllGlobals()
  useSession.setState({ user: null, loading: false })
})

const board = {
  id: 'abcdefghijkl',
  title: 'Untitled board',
  persistence: 'temporary',
  role: 'owner',
  createdAt: '',
  updatedAt: '',
  lastActivityAt: '',
  expiresAt: '',
}

describe('Landing page', () => {
  it('shows branding, tagline and optional sign in/up', () => {
    useSession.setState({ user: null, loading: false })
    renderAt('/', { '/': <Landing /> })
    expect(screen.getByRole('heading', { level: 1, name: 'LiveWhiteBoard' })).toBeInTheDocument()
    expect(screen.getByText('Draw. Share. Collaborate.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign up' })).toBeInTheDocument()
  })

  it('creates a guest board without authentication and opens the editor', async () => {
    useSession.setState({ user: null, loading: false })
    const calls = mockFetch([
      { method: 'POST', path: '/api/boards', status: 201, body: { board, recoveryKey: 'k'.repeat(43) } },
    ])
    renderAt('/', { '/': <Landing />, '/b/:id': <div>editor open</div> })
    await userEvent.click(screen.getByRole('button', { name: 'Create whiteboard' }))
    expect(await screen.findByText('editor open')).toBeInTheDocument()
    expect(calls.map((c) => c.url)).toEqual(['/api/boards'])
    expect(getRecoveryKey(board.id)).toBe('k'.repeat(43))
  })

  it('shows an error when board creation fails', async () => {
    mockFetch([
      {
        method: 'POST',
        path: '/api/boards',
        status: 429,
        body: { error: { code: 'rate_limited', message: 'Too many requests.' } },
      },
    ])
    renderAt('/', { '/': <Landing /> })
    await userEvent.click(screen.getByRole('button', { name: 'Create whiteboard' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests.')
  })
})

describe('Authentication pages', () => {
  it('registers and redirects to the dashboard', async () => {
    const calls = mockFetch([
      {
        method: 'POST',
        path: '/api/auth/register',
        status: 201,
        body: { user: { id: 'u', email: 'a@b.co', displayName: 'A' } },
      },
    ])
    renderAt('/register', { '/register': <AuthPage mode="register" />, '/dashboard': <div>dashboard</div> })
    await userEvent.type(screen.getByLabelText('Display name'), 'Ada')
    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 's3cure-password')
    await userEvent.click(screen.getByRole('button', { name: 'Sign up' }))
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
    expect(calls[0].body).toEqual({
      email: 'ada@example.com',
      password: 's3cure-password',
      displayName: 'Ada',
    })
  })

  it('rejects short passwords before calling the API', async () => {
    const calls = mockFetch([])
    renderAt('/register', { '/register': <AuthPage mode="register" /> })
    await userEvent.type(screen.getByLabelText('Display name'), 'Ada')
    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'short')
    fireEvent.submit(screen.getByRole('button', { name: 'Sign up' }).closest('form')!)
    expect(await screen.findByRole('alert')).toHaveTextContent('at least 8 characters')
    expect(calls).toHaveLength(0)
  })

  it('shows invalid credential errors on login', async () => {
    mockFetch([
      {
        method: 'POST',
        path: '/api/auth/login',
        status: 401,
        body: { error: { code: 'invalid_credentials', message: 'Email or password is incorrect.' } },
      },
    ])
    renderAt('/login', { '/login': <AuthPage mode="login" /> })
    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'wrong-password')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.')
  })

  it('claims the guest board after sign-up when coming from "Save my board"', async () => {
    const calls = mockFetch([
      {
        method: 'POST',
        path: '/api/auth/register',
        status: 201,
        body: { user: { id: 'u', email: 'a@b.co', displayName: 'A' } },
      },
      {
        method: 'POST',
        path: `/api/boards/${board.id}/claim`,
        body: { board: { ...board, persistence: 'permanent' } },
      },
    ])
    renderAt(`/register?claim=${board.id}`, {
      '/register': <AuthPage mode="register" />,
      '/b/:id': <div>back in editor</div>,
    })
    await userEvent.type(screen.getByLabelText('Display name'), 'Ada')
    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 's3cure-password')
    await userEvent.click(screen.getByRole('button', { name: 'Sign up and save board' }))
    expect(await screen.findByText('back in editor')).toBeInTheDocument()
    expect(calls.map((c) => c.url)).toContain(`/api/boards/${board.id}/claim`)
  })

  it('only allows same-site redirects', () => {
    expect(safeNext('/b/abc')).toBe('/b/abc')
    expect(safeNext('//evil.example')).toBe('/dashboard')
    expect(safeNext('https://evil.example')).toBe('/dashboard')
    expect(safeNext('/\\evil.example')).toBe('/dashboard')
    expect(safeNext(null)).toBe('/dashboard')
  })
})

describe('Join page', () => {
  it('asks for the password on protected links and joins', async () => {
    const calls = mockFetch([
      {
        method: 'POST',
        path: '/api/share/inspect',
        body: { boardTitle: 'Team', permission: 'write', requiresPassword: true, alreadyMember: false },
      },
      {
        method: 'POST',
        path: '/api/share/redeem',
        body: { boardId: board.id, permission: 'write', role: 'write' },
      },
    ])
    renderAt('/s/tok', { '/s/:token': <JoinPage />, '/b/:id': <div>joined</div> })
    expect(await screen.findByRole('heading', { name: 'Team' })).toBeInTheDocument()
    expect(screen.getByLabelText('Your name')).toHaveValue('')
    await userEvent.type(screen.getByLabelText('Your name'), 'Grace')
    await userEvent.type(screen.getByLabelText('Link password'), 'open-sesame')
    await userEvent.click(screen.getByRole('button', { name: 'Join board' }))
    await waitFor(() => expect(screen.getByText('joined')).toBeInTheDocument())
    expect(calls[1].body).toEqual({ token: 'tok', password: 'open-sesame' })
    expect(JSON.parse(localStorage.getItem('lwb:identity') ?? '{}').name).toBe('Grace')
  })

  it('asks a guest for a name before joining', async () => {
    const calls = mockFetch([
      {
        method: 'POST',
        path: '/api/share/inspect',
        body: { boardTitle: 'Team', permission: 'write', requiresPassword: false, alreadyMember: false },
      },
    ])
    renderAt('/s/tok', { '/s/:token': <JoinPage />, '/b/:id': <div>joined</div> })
    expect(await screen.findByRole('heading', { name: 'Team' })).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Your name'), '   ')
    await userEvent.click(screen.getByRole('button', { name: 'Join board' }))
    expect(await screen.findByText(/Enter your name/)).toBeInTheDocument()
    expect(calls).toHaveLength(1)
  })

  it('explains revoked links', async () => {
    mockFetch([
      {
        method: 'POST',
        path: '/api/share/inspect',
        status: 410,
        body: {
          error: { code: 'link_revoked', message: 'This share link has been revoked by the board owner.' },
        },
      },
    ])
    renderAt('/s/tok', { '/s/:token': <JoinPage /> })
    expect(await screen.findByText(/revoked by the board owner/)).toBeInTheDocument()
  })

  it('tells read-only invitees they can only view', async () => {
    mockFetch([
      {
        method: 'POST',
        path: '/api/share/inspect',
        body: { boardTitle: 'Demo', permission: 'read', requiresPassword: false, alreadyMember: false },
      },
    ])
    renderAt('/s/tok', { '/s/:token': <JoinPage /> })
    expect(await screen.findByText(/read only/)).toBeInTheDocument()
  })
})

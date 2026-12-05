import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { BoardDoc } from '../../board/boardDoc'
import { getSavedLinks } from '../../lib/storage'
import type { Board, ShareLink } from '../../lib/types'
import { mockFetch } from '../../test/utils'
import { HistoryPanel } from './HistoryPanel'
import { ShareDialog } from './ShareDialog'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

const board: Board = {
  id: 'abcdefghijkl',
  title: 'Plan',
  persistence: 'temporary',
  role: 'owner',
  createdAt: '',
  updatedAt: '',
  lastActivityAt: '',
  expiresAt: null,
}

const link: ShareLink = {
  id: 'l1',
  boardId: board.id,
  tokenHint: 'abc123',
  label: '',
  permission: 'write',
  expiresAt: null,
  maxUnique: 5,
  maxConcurrent: 2,
  hasPassword: false,
  uniqueCount: 3,
  activeCount: 1,
  revokedAt: null,
  createdAt: new Date().toISOString(),
  lastUsedAt: null,
  status: 'active',
}

describe('Share dialog', () => {
  it('lets guests create basic links and remembers the URL locally', async () => {
    const calls = mockFetch([
      { path: `/api/boards/${board.id}/links`, body: { links: [] } },
      {
        method: 'POST',
        path: `/api/boards/${board.id}/links`,
        body: { link: { ...link, permission: 'read' }, token: 't', url: 'https://app.test/s/t' },
      },
    ])
    render(<ShareDialog board={board} signedIn={false} onClose={() => {}} />)
    expect(await screen.findByText(/No links yet/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Expires')).not.toBeInTheDocument()
    expect(screen.getByText(/Sign up and save the board/)).toBeInTheDocument()

    await userEvent.selectOptions(screen.getByLabelText('Access'), 'read')
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }))
    expect(await screen.findByLabelText('New share link')).toHaveValue('https://app.test/s/t')
    const post = calls.find((c) => c.method === 'POST')
    expect(post?.body).toEqual({ permission: 'read', label: '' })
    expect(getSavedLinks(board.id)[0]?.url).toBe('https://app.test/s/t')
  })

  it('shows advanced options and usage for saved boards of signed-in owners', async () => {
    mockFetch([{ path: `/api/boards/${board.id}/links`, body: { links: [link] } }])
    render(<ShareDialog board={{ ...board, persistence: 'permanent' }} signedIn onClose={() => {}} />)
    expect(await screen.findByText(/3 \/ 5 joined · 1 \/ 2 online/)).toBeInTheDocument()
    expect(screen.getByLabelText('Expires')).toBeInTheDocument()
    expect(screen.getByLabelText('Max people (total)')).toBeInTheDocument()
    expect(screen.getByText(/can't be shown again/)).toBeInTheDocument()
  })

  it('revokes a link after confirmation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const calls = mockFetch([
      { path: `/api/boards/${board.id}/links`, body: { links: [link] } },
      { method: 'DELETE', path: `/api/boards/${board.id}/links/l1`, status: 204 },
    ])
    render(<ShareDialog board={board} signedIn={false} onClose={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true))
  })
})

describe('History panel', () => {
  it('restores a version into the shared document after saving a restore point', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const old = new BoardDoc(new Y.Doc())
    old.add({
      type: 'rect',
      x: 1,
      y: 1,
      width: 5,
      height: 5,
      rotation: 0,
      stroke: '#0f172a',
      fill: 'transparent',
      strokeWidth: 2,
      opacity: 1,
    })
    const bytes = Y.encodeStateAsUpdate(old.doc)

    const posts: unknown[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/snapshots/7')) return new Response(bytes as BodyInit, { status: 200 })
        if (init?.method === 'POST') {
          posts.push(JSON.parse(String(init.body)))
          return new Response(JSON.stringify({ saved: true, snapshot: null }), { status: 200 })
        }
        return new Response(
          JSON.stringify({
            snapshots: [
              {
                id: 7,
                sizeBytes: 100,
                kind: 'manual',
                label: 'v1',
                createdBy: 'Ann',
                createdAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200 },
        )
      }),
    )

    const bd = new BoardDoc(new Y.Doc())
    bd.add({
      type: 'ellipse',
      x: 0,
      y: 0,
      width: 5,
      height: 5,
      rotation: 0,
      stroke: '#0f172a',
      fill: 'transparent',
      strokeWidth: 2,
      opacity: 1,
    })
    render(<HistoryPanel boardId={board.id} bd={bd} canWrite onClose={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(bd.list().map((s) => s.type)).toEqual(['rect']))
    expect(posts[0]).toEqual({ kind: 'restore', label: 'Before restore' })
  })

  it('hides saving and restoring from read-only users', async () => {
    mockFetch([
      {
        path: `/api/boards/${board.id}/snapshots`,
        body: {
          snapshots: [
            {
              id: 7,
              sizeBytes: 100,
              kind: 'auto',
              label: '',
              createdBy: '',
              createdAt: new Date().toISOString(),
            },
          ],
        },
      },
    ])
    render(
      <HistoryPanel boardId={board.id} bd={new BoardDoc(new Y.Doc())} canWrite={false} onClose={() => {}} />,
    )
    expect(await screen.findByText('Autosave')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Restore' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Version name')).not.toBeInTheDocument()
  })
})

import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockFetch, renderAt } from '../../test/utils'
import BoardPage from './BoardPage'

afterEach(() => vi.unstubAllGlobals())

describe('Board page', () => {
  it('explains when a board is not available', async () => {
    mockFetch([])
    renderAt('/b/abcdefghijkl', { '/b/:id': <BoardPage /> })
    expect(await screen.findByRole('heading', { name: 'Board not available' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go home' })).toHaveAttribute('href', '/')
  })

  it('shows a generic error for server failures', async () => {
    mockFetch([
      {
        path: '/api/boards/abcdefghijkl',
        status: 500,
        body: { error: { code: 'internal', message: 'Oops.' } },
      },
    ])
    renderAt('/b/abcdefghijkl', { '/b/:id': <BoardPage /> })
    expect(await screen.findByRole('heading', { name: 'Could not open the board' })).toBeInTheDocument()
    expect(screen.getByText('Oops.')).toBeInTheDocument()
  })
})

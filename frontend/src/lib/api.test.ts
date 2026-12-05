import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockFetch } from '../test/utils'
import { ApiError, api, CSRF_HEADER } from './api'

afterEach(() => vi.unstubAllGlobals())

describe('api client', () => {
  it('sends the CSRF header and credentials on every request', async () => {
    const calls = mockFetch([
      { method: 'POST', path: '/api/boards', status: 201, body: { board: { id: 'b1' } } },
    ])
    await api.createBoard('Plan')
    expect(calls[0].headers[CSRF_HEADER]).toBe('1')
    expect(calls[0].body).toEqual({ title: 'Plan' })
    const init = (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0][1]
    expect(init.credentials).toBe('include')
  })

  it('turns API error bodies into ApiError with code and message', async () => {
    mockFetch([
      {
        method: 'POST',
        path: '/api/share/redeem',
        status: 410,
        body: { error: { code: 'link_revoked', message: 'Revoked.' } },
      },
    ])
    const err = await api.redeemLink('t').catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(410)
    expect(err.code).toBe('link_revoked')
    expect(err.message).toBe('Revoked.')
  })

  it('reports network failures with a friendly message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const err = await api.me().catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.code).toBe('network')
  })

  it('returns null for a missing snapshot instead of throwing', async () => {
    mockFetch([])
    await expect(api.snapshotState('b1', 'latest')).resolves.toBeNull()
  })

  it('url-encodes path parameters', async () => {
    const calls = mockFetch([])
    await api.getBoard('../admin').catch(() => undefined)
    expect(calls[0].url).toContain('/api/boards/..%2Fadmin')
  })
})

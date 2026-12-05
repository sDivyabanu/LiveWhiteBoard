import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { BoardDoc } from '../board/boardDoc'
import { mockFetch } from '../test/utils'
import { makeAuthEndpoint } from './authEndpoint'
import { viewportFor, visibleRect } from './followViewport'
import { createSnapshotScheduler, recoverIfEmpty } from './usePersistence'
import { roomId } from './types'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('auth endpoint', () => {
  it('returns the token issued by the backend', async () => {
    const calls = mockFetch([{ method: 'POST', path: '/api/liveblocks/auth', body: { token: 'tok' } }])
    const auth = makeAuthEndpoint(() => {})
    await expect(auth('lwb-abcdefghijkl')).resolves.toEqual({ token: 'tok' })
    expect(calls[0].body).toMatchObject({ room: 'lwb-abcdefghijkl' })
    expect(calls[0].headers['X-LWB-Request']).toBe('1')
  })

  it.each([
    [404, 'not_found', 'not_found'],
    [410, 'link_revoked', 'revoked'],
    [410, 'link_expired', 'expired'],
    [429, 'link_busy', 'link_busy'],
    [503, 'collaboration_unavailable', 'unavailable'],
  ])('reports a %i %s refusal as forbidden (%s)', async (status, code, reason) => {
    mockFetch([
      { method: 'POST', path: '/api/liveblocks/auth', status, body: { error: { code, message: 'x' } } },
    ])
    const onDenied = vi.fn()
    const result = await makeAuthEndpoint(onDenied)('lwb-abcdefghijkl')
    expect(result).toEqual({ error: 'forbidden', reason })
    expect(onDenied).toHaveBeenCalledWith(reason)
  })

  it('rethrows network errors so Liveblocks retries', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    const onDenied = vi.fn()
    await expect(makeAuthEndpoint(onDenied)('lwb-abcdefghijkl')).rejects.toThrow()
    expect(onDenied).not.toHaveBeenCalled()
  })

  it('uses the same room id format as the backend', () => {
    expect(roomId('abcdefghijkl')).toBe('lwb-abcdefghijkl')
  })
})

describe('follow viewport', () => {
  it('shows the same area another participant sees', () => {
    const theirs = visibleRect({ x: -100, y: -50, scale: 2 }, 800, 600)
    expect(theirs).toEqual({ x: 50, y: 25, w: 400, h: 300 })
    const mine = viewportFor(theirs, 400, 300)
    expect(mine.scale).toBe(1)
    expect(visibleRect(mine, 400, 300)).toEqual(theirs)
  })
})

describe('snapshot scheduler', () => {
  it('debounces saves and enforces a maximum wait', async () => {
    vi.useFakeTimers()
    const save = vi.fn().mockResolvedValue(undefined)
    const s = createSnapshotScheduler(save, 3000, 10000)
    s.schedule()
    await vi.advanceTimersByTimeAsync(2000)
    s.schedule()
    await vi.advanceTimersByTimeAsync(2000)
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(save).toHaveBeenCalledTimes(1)

    // Continuous edits still save within the maximum wait.
    for (let i = 0; i < 6; i++) {
      s.schedule()
      await vi.advanceTimersByTimeAsync(2000)
    }
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('flushes a pending save', async () => {
    vi.useFakeTimers()
    const save = vi.fn().mockResolvedValue(undefined)
    const s = createSnapshotScheduler(save)
    s.flush()
    expect(save).not.toHaveBeenCalled()
    s.schedule()
    s.flush()
    await vi.advanceTimersByTimeAsync(0)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('keeps working after a failed save', async () => {
    vi.useFakeTimers()
    const save = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(undefined)
    const s = createSnapshotScheduler(save, 100, 1000)
    s.schedule()
    await vi.advanceTimersByTimeAsync(100)
    s.schedule()
    await vi.advanceTimersByTimeAsync(100)
    expect(save).toHaveBeenCalledTimes(2)
  })
})

describe('recovery from the latest snapshot', () => {
  function snapshotWithOneShape() {
    const src = new BoardDoc(new Y.Doc())
    src.add({
      type: 'rect',
      x: 1,
      y: 2,
      width: 3,
      height: 4,
      rotation: 0,
      stroke: '#0f172a',
      fill: 'transparent',
      strokeWidth: 2,
      opacity: 1,
    })
    return Y.encodeStateAsUpdate(src.doc)
  }

  function stubSnapshot(bytes: Uint8Array | null) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        bytes
          ? new Response(bytes as BodyInit, { status: 200 })
          : new Response(JSON.stringify({ error: { code: 'not_found', message: 'none' } }), { status: 404 }),
      ),
    )
  }

  it('restores an empty document', async () => {
    stubSnapshot(snapshotWithOneShape())
    const doc = new Y.Doc()
    await expect(recoverIfEmpty('abcdefghijkl', doc)).resolves.toBe(true)
    expect(new BoardDoc(doc).list()).toHaveLength(1)
  })

  it('leaves a non-empty document alone', async () => {
    stubSnapshot(snapshotWithOneShape())
    const bd = new BoardDoc(new Y.Doc())
    bd.add({
      type: 'text',
      x: 0,
      y: 0,
      width: 10,
      rotation: 0,
      stroke: '#0f172a',
      fill: 'transparent',
      strokeWidth: 1,
      opacity: 1,
      text: 'hi',
      fontSize: 16,
    })
    await expect(recoverIfEmpty('abcdefghijkl', bd.doc)).resolves.toBe(false)
    expect(bd.list()).toHaveLength(1)
  })

  it('does nothing when there is no snapshot', async () => {
    stubSnapshot(null)
    await expect(recoverIfEmpty('abcdefghijkl', new Y.Doc())).resolves.toBe(false)
  })

  it('is idempotent when applied twice', async () => {
    const bytes = snapshotWithOneShape()
    const doc = new Y.Doc()
    Y.applyUpdate(doc, bytes)
    Y.applyUpdate(doc, bytes)
    expect(new BoardDoc(doc).list()).toHaveLength(1)
  })
})

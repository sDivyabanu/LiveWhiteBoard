import type {
  Activity,
  Board,
  CreatedBoard,
  CreatedLink,
  Inspection,
  LinkInput,
  Member,
  Redemption,
  ShareLink,
  Snapshot,
  User,
} from './types'

/** Base URL of the API. Empty means same origin (Vite proxy / Vercel rewrite). */
export const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')

/** Custom header required by the backend's CSRF protection. */
export const CSRF_HEADER = 'X-LWB-Request'

/** An error returned by the API, with a stable machine-readable code. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

interface RequestOptions {
  method?: string
  body?: unknown
  keepalive?: boolean
  signal?: AbortSignal
}

async function raw(path: string, opts: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { [CSRF_HEADER]: '1' }
  let body: BodyInit | undefined
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }
  let res: Response
  try {
    res = await fetch(API_BASE + path, {
      method: opts.method ?? 'GET',
      headers,
      body,
      credentials: 'include',
      keepalive: opts.keepalive,
      signal: opts.signal,
    })
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    throw new ApiError(0, 'network', 'Cannot reach the server. Check your connection and try again.')
  }
  if (!res.ok) {
    let code = 'http_' + res.status
    let message = 'Something went wrong. Please try again.'
    try {
      const data = (await res.json()) as { error?: { code?: string; message?: string } }
      if (data.error?.code) code = data.error.code
      if (data.error?.message) message = data.error.message
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, code, message)
  }
  return res
}

/** Performs a JSON request and returns the decoded body (or undefined for 204). */
export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await raw(path, opts)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

const enc = encodeURIComponent

export const api = {
  // Auth
  me: () => request<{ user: User | null; hasGuestIdentity: boolean }>('/api/auth/me'),
  register: (email: string, password: string, displayName: string) =>
    request<{ user: User }>('/api/auth/register', { method: 'POST', body: { email, password, displayName } }),
  login: (email: string, password: string) =>
    request<{ user: User }>('/api/auth/login', { method: 'POST', body: { email, password } }),
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),

  // Boards
  createBoard: (title?: string) =>
    request<CreatedBoard>('/api/boards', { method: 'POST', body: title ? { title } : {} }),
  listBoards: (q = '') =>
    request<{ boards: Board[] }>('/api/boards' + (q ? `?q=${enc(q)}` : '')).then((r) => r.boards),
  getBoard: (id: string) => request<{ board: Board }>(`/api/boards/${enc(id)}`).then((r) => r.board),
  renameBoard: (id: string, title: string) =>
    request<{ board: Board }>(`/api/boards/${enc(id)}`, { method: 'PATCH', body: { title } }).then(
      (r) => r.board,
    ),
  deleteBoard: (id: string) => request<void>(`/api/boards/${enc(id)}`, { method: 'DELETE' }),
  claimBoard: (id: string, recoveryKey?: string) =>
    request<{ board: Board }>(`/api/boards/${enc(id)}/claim`, {
      method: 'POST',
      body: recoveryKey ? { recoveryKey } : {},
    }).then((r) => r.board),
  recoverBoard: (id: string, recoveryKey: string) =>
    request<CreatedBoard>(`/api/boards/${enc(id)}/recover`, { method: 'POST', body: { recoveryKey } }),
  rotateRecoveryKey: (id: string) =>
    request<{ recoveryKey: string }>(`/api/boards/${enc(id)}/recovery-key`, { method: 'POST', body: {} }),
  members: (id: string) =>
    request<{ members: Member[] }>(`/api/boards/${enc(id)}/members`).then((r) => r.members),
  addCollaborator: (id: string, email: string, permission: 'read' | 'write') =>
    request<{ member: Member }>(`/api/boards/${enc(id)}/collaborators`, {
      method: 'POST',
      body: { email, permission },
    }),
  removeMember: (id: string, memberId: string) =>
    request<void>(`/api/boards/${enc(id)}/members/${enc(memberId)}`, { method: 'DELETE' }),
  transferOwnership: (id: string, email: string) =>
    request<{ board: Board }>(`/api/boards/${enc(id)}/transfer`, { method: 'POST', body: { email } }),
  activity: (id: string) =>
    request<{ activity: Activity[] }>(`/api/boards/${enc(id)}/activity`).then((r) => r.activity),

  // Sharing
  listLinks: (id: string) =>
    request<{ links: ShareLink[] }>(`/api/boards/${enc(id)}/links`).then((r) => r.links),
  createLink: (id: string, input: LinkInput) =>
    request<CreatedLink>(`/api/boards/${enc(id)}/links`, { method: 'POST', body: input }),
  updateLink: (id: string, linkId: string, input: LinkInput) =>
    request<{ link: ShareLink }>(`/api/boards/${enc(id)}/links/${enc(linkId)}`, {
      method: 'PATCH',
      body: input,
    }).then((r) => r.link),
  revokeLink: (id: string, linkId: string) =>
    request<void>(`/api/boards/${enc(id)}/links/${enc(linkId)}`, { method: 'DELETE' }),
  inspectLink: (token: string) =>
    request<Inspection>('/api/share/inspect', { method: 'POST', body: { token } }),
  redeemLink: (token: string, password?: string) =>
    request<Redemption>('/api/share/redeem', {
      method: 'POST',
      body: password ? { token, password } : { token },
    }),

  // Collaboration
  liveblocksAuth: (room: string, name: string, color: string) =>
    raw('/api/liveblocks/auth', { method: 'POST', body: { room, name, color } }).then(
      (r) => r.json() as Promise<{ token: string }>,
    ),
  heartbeat: (id: string) =>
    request<{ role: 'owner' | 'write' | 'read' }>(`/api/boards/${enc(id)}/presence/heartbeat`, {
      method: 'POST',
    }),
  leave: (id: string) =>
    request<void>(`/api/boards/${enc(id)}/presence/leave`, { method: 'POST', keepalive: true }).catch(
      () => undefined,
    ),

  // Persistence
  saveSnapshot: (id: string, kind: 'auto' | 'manual' | 'restore', label = '') =>
    request<{ saved: boolean; snapshot: Snapshot | null }>(`/api/boards/${enc(id)}/snapshots`, {
      method: 'POST',
      body: { kind, label },
    }),
  listSnapshots: (id: string) =>
    request<{ snapshots: Snapshot[] }>(`/api/boards/${enc(id)}/snapshots`).then((r) => r.snapshots),
  /** Returns the binary Yjs update of a snapshot, or null if none exists. */
  snapshotState: async (id: string, snapshotId: number | 'latest'): Promise<Uint8Array | null> => {
    try {
      const res = await raw(`/api/boards/${enc(id)}/snapshots/${snapshotId}`)
      return new Uint8Array(await res.arrayBuffer())
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null
      throw err
    }
  },
}

/** Human-friendly message for any thrown value. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error) return err.message
  return 'Something went wrong.'
}

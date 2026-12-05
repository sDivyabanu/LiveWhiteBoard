// Shapes of the JSON returned by the LiveWhiteBoard API.

export type Role = 'owner' | 'write' | 'read'
export type Permission = 'read' | 'write'

export interface User {
  id: string
  email: string
  displayName: string
  createdAt: string
}

export interface Board {
  id: string
  title: string
  persistence: 'temporary' | 'permanent'
  ownerName?: string
  createdAt: string
  updatedAt: string
  lastActivityAt: string
  expiresAt: string | null
  role: Role
}

export interface CreatedBoard {
  board: Board
  recoveryKey?: string
}

export type LinkStatus = 'active' | 'expired' | 'revoked' | 'full'

export interface ShareLink {
  id: string
  boardId: string
  tokenHint: string
  label: string
  permission: Permission
  expiresAt: string | null
  maxUnique: number | null
  maxConcurrent: number | null
  hasPassword: boolean
  uniqueCount: number
  activeCount: number
  revokedAt: string | null
  createdAt: string
  lastUsedAt: string | null
  status: LinkStatus
}

export interface CreatedLink {
  link: ShareLink
  token: string
  url: string
}

export interface LinkInput {
  permission?: Permission
  label?: string
  expiresIn?: '1h' | '24h' | '7d' | 'never'
  expiresAt?: string
  maxUnique?: number
  maxConcurrent?: number
  password?: string
  clearLimits?: boolean
}

export interface Inspection {
  boardTitle: string
  permission: Permission
  requiresPassword: boolean
  alreadyMember: boolean
}

export interface Redemption {
  boardId: string
  permission: Permission
  role: Role
}

export interface Member {
  id: string
  kind: 'collaborator' | 'link'
  userId?: string
  displayName: string
  email?: string
  permission: Permission
  linkId?: string
  joinedAt: string
  lastSeenAt: string
}

export interface Snapshot {
  id: number
  sizeBytes: number
  kind: 'auto' | 'manual' | 'restore'
  label: string
  createdBy: string
  createdAt: string
}

export interface Activity {
  id: number
  actorName: string
  action: string
  details: Record<string, unknown>
  createdAt: string
}

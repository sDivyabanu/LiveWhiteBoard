import type { LinkInput, Permission, ShareLink } from './types'

/** Form state of the share-link editor (strings, as typed by the user). */
export interface LinkForm {
  permission: Permission
  label: string
  /** "keep" leaves an existing link's expiry unchanged when editing. */
  expiry: 'never' | '1h' | '24h' | '7d' | 'custom' | 'keep'
  /** Value of a datetime-local input (local time). */
  expiresAt: string
  maxUnique: string
  maxConcurrent: string
  password: string
  hasPassword: boolean
}

export const emptyLinkForm: LinkForm = {
  permission: 'write',
  label: '',
  expiry: 'never',
  expiresAt: '',
  maxUnique: '',
  maxConcurrent: '',
  password: '',
  hasPassword: false,
}

export function linkFormFrom(link: ShareLink): LinkForm {
  return {
    permission: link.permission,
    label: link.label,
    expiry: link.expiresAt ? 'keep' : 'never',
    expiresAt: '',
    maxUnique: link.maxUnique ? String(link.maxUnique) : '',
    maxConcurrent: link.maxConcurrent ? String(link.maxConcurrent) : '',
    password: '',
    hasPassword: link.hasPassword,
  }
}

function positiveInt(v: string): number | undefined {
  const n = Number(v)
  return v.trim() && Number.isInteger(n) && n > 0 ? n : undefined
}

/**
 * Converts the form into the API's LinkInput. Only basic fields are sent
 * when advanced options are unavailable, so a guest never triggers the
 * backend's account_required check by accident.
 */
export function buildLinkInput(f: LinkForm, advanced: boolean): LinkInput {
  const input: LinkInput = { permission: f.permission, label: f.label.trim() }
  if (!advanced) return input
  if (f.expiry === 'custom') {
    if (f.expiresAt) input.expiresAt = new Date(f.expiresAt).toISOString()
  } else if (f.expiry !== 'keep') {
    input.expiresIn = f.expiry
  }
  // The backend clears both limits first and then applies the ones given,
  // so an emptied field removes that limit when editing a link.
  input.clearLimits = true
  const maxUnique = positiveInt(f.maxUnique)
  const maxConcurrent = positiveInt(f.maxConcurrent)
  if (maxUnique) input.maxUnique = maxUnique
  if (maxConcurrent) input.maxConcurrent = maxConcurrent
  if (f.password) input.password = f.password
  return input
}

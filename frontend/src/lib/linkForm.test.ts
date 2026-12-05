import { describe, expect, it } from 'vitest'
import { buildLinkInput, emptyLinkForm, linkFormFrom } from './linkForm'
import type { ShareLink } from './types'

describe('share link form', () => {
  it('sends only basic fields when advanced options are unavailable', () => {
    const input = buildLinkInput(
      {
        ...emptyLinkForm,
        permission: 'read',
        label: ' Team ',
        expiry: '1h',
        maxUnique: '5',
        password: 'secret',
      },
      false,
    )
    expect(input).toEqual({ permission: 'read', label: 'Team' })
  })

  it('maps advanced options', () => {
    const input = buildLinkInput(
      { ...emptyLinkForm, expiry: '7d', maxUnique: '10', maxConcurrent: '3', password: 'pass1' },
      true,
    )
    expect(input).toEqual({
      permission: 'write',
      label: '',
      expiresIn: '7d',
      clearLimits: true,
      maxUnique: 10,
      maxConcurrent: 3,
      password: 'pass1',
    })
  })

  it('converts a custom local date to an ISO timestamp', () => {
    const input = buildLinkInput({ ...emptyLinkForm, expiry: 'custom', expiresAt: '2030-01-02T03:04' }, true)
    expect(input.expiresAt).toBe(new Date('2030-01-02T03:04').toISOString())
    expect(input.expiresIn).toBeUndefined()
  })

  it('ignores invalid limits and keeps an existing expiry when editing', () => {
    const link = {
      permission: 'read',
      label: 'x',
      expiresAt: '2030-01-01T00:00:00Z',
      maxUnique: 4,
      maxConcurrent: null,
      hasPassword: true,
    } as ShareLink
    const form = linkFormFrom(link)
    expect(form.expiry).toBe('keep')
    const input = buildLinkInput({ ...form, maxUnique: '-2' }, true)
    expect(input.expiresIn).toBeUndefined()
    expect(input.expiresAt).toBeUndefined()
    expect(input.maxUnique).toBeUndefined()
    expect(input.password).toBeUndefined()
    expect(input.clearLimits).toBe(true)
  })
})

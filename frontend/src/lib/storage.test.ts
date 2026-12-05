import { beforeEach, describe, expect, it } from 'vitest'
import { COLORS, getIdentity, setIdentity } from './storage'

describe('guest identity', () => {
  beforeEach(() => localStorage.clear())

  it('starts with no name and a remembered color', () => {
    const first = getIdentity()
    expect(first.name).toBe('')
    expect(COLORS).toContain(first.color)
    expect(getIdentity().color).toBe(first.color)
  })

  it('keeps the name the guest typed, trimmed', () => {
    const { color } = getIdentity()
    setIdentity({ name: '  Ada  ', color })
    expect(getIdentity()).toEqual({ name: 'Ada', color })
  })

  it('clears names that older versions generated', () => {
    localStorage.setItem('lwb:identity', JSON.stringify({ name: 'Lucky Panda', color: '#2563eb' }))
    expect(getIdentity()).toEqual({ name: '', color: '#2563eb' })
    expect(JSON.parse(localStorage.getItem('lwb:identity') ?? '{}').name).toBe('')
  })

  it('adds a color to a stored name that has none', () => {
    localStorage.setItem('lwb:identity', JSON.stringify({ name: 'Ada' }))
    const id = getIdentity()
    expect(id.name).toBe('Ada')
    expect(COLORS).toContain(id.color)
  })
})

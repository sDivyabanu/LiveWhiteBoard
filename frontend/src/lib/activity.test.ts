import { describe, expect, it } from 'vitest'
import { describeActivity } from './activity'
import type { Activity } from './types'

const a = (action: string, details: Record<string, unknown> = {}): Activity => ({
  id: 1,
  actorName: 'Ann',
  action,
  details,
  createdAt: '',
})

describe('activity descriptions', () => {
  it('describes known actions', () => {
    expect(describeActivity(a('board.renamed', { title: 'Plan' }))).toBe('renamed the board to “Plan”')
    expect(describeActivity(a('link.created', { permission: 'read' }))).toBe('created a view-only link')
    expect(describeActivity(a('participant.joined', { permission: 'write' }))).toBe('joined with edit access')
    expect(describeActivity(a('snapshot.restore'))).toBe('restored an earlier version')
  })

  it('falls back for unknown actions and odd details', () => {
    expect(describeActivity(a('something.new_thing'))).toBe('something new thing')
    expect(describeActivity(a('board.renamed', { title: 5 }))).toBe('renamed the board')
  })
})

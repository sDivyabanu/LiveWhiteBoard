import type { Activity } from './types'

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function access(v: unknown): string {
  return v === 'read' ? 'view-only' : 'edit'
}

/** Human-readable description of an activity entry (after the actor's name). */
export function describeActivity(a: Activity): string {
  const d = a.details ?? {}
  switch (a.action) {
    case 'board.created':
      return 'created the board'
    case 'board.renamed':
      return str(d.title) ? `renamed the board to “${str(d.title)}”` : 'renamed the board'
    case 'board.claimed':
      return 'saved the board to their account'
    case 'board.ownership_recovered':
      return 'recovered ownership with the owner key'
    case 'board.ownership_transferred':
      return str(d.to) ? `transferred ownership to ${str(d.to)}` : 'transferred ownership'
    case 'collaborator.added':
      return `added ${str(d.user) || 'a collaborator'} with ${access(d.permission)} access`
    case 'member.removed':
      return 'removed a member'
    case 'link.created':
      return `created ${d.permission === 'read' ? 'a view-only' : 'an edit'} link`
    case 'link.updated':
      return 'changed a share link'
    case 'link.revoked':
      return 'revoked a share link'
    case 'participant.joined':
      return `joined with ${access(d.permission)} access`
    case 'snapshot.manual':
      return str(d.label) ? `saved version “${str(d.label)}”` : 'saved a version'
    case 'snapshot.restore':
      return 'restored an earlier version'
    case 'snapshot.auto':
      return 'autosaved the board'
    default:
      return a.action.replace(/[._]/g, ' ')
  }
}

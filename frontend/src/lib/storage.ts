// Small, typed wrappers around localStorage.
//
// What is stored here is deliberately limited:
// - the guest's chosen display name and cursor color (not sensitive);
// - guest owner recovery keys, so the owner can view/copy them later. The
//   primary ownership credential is the HTTP-only guest cookie, which page
//   scripts cannot read; the recovery key only matters for moving ownership
//   to another device or claiming from another browser;
// - share links a guest generated, because tokens are hashed server-side and
//   cannot be shown again.

const PREFIX = 'lwb:'

function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(PREFIX + key)
    return v === null ? fallback : (JSON.parse(v) as T)
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown) {
  try {
    if (value === undefined || value === null) localStorage.removeItem(PREFIX + key)
    else localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    /* storage full or disabled: non-fatal */
  }
}

export const COLORS = [
  '#e11d48',
  '#ea580c',
  '#ca8a04',
  '#16a34a',
  '#0891b2',
  '#2563eb',
  '#7c3aed',
  '#c026d3',
  '#db2777',
  '#0d9488',
]

// Names that older versions generated automatically ("Swift Otter"). They are
// cleared so every guest shows the name they typed, or "Guest".
const LEGACY_GENERATED_NAME =
  /^(Swift|Calm|Bright|Bold|Clever|Happy|Brave|Witty|Sunny|Lucky) (Otter|Falcon|Panda|Koala|Fox|Heron|Lynx|Dolphin|Owl|Tiger)$/

function pick<T>(list: T[]): T {
  return list[Math.floor(Math.random() * list.length)]
}

export interface Identity {
  name: string
  color: string
}

/**
 * The guest's display identity. The name is empty until the guest types one
 * (the server then shows them as "Guest"); the cursor color is picked once.
 */
export function getIdentity(): Identity {
  const stored = read<Partial<Identity> | null>('identity', null)
  let name = typeof stored?.name === 'string' ? stored.name : ''
  let color = typeof stored?.color === 'string' ? stored.color : ''
  const generated = LEGACY_GENERATED_NAME.test(name)
  if (generated) name = ''
  if (!color || generated) {
    color ||= pick(COLORS)
    write('identity', { name, color })
  }
  return { name, color }
}

export function setIdentity(id: Identity) {
  write('identity', { name: id.name.trim().slice(0, 40), color: id.color })
}

export function getRecoveryKey(boardId: string): string | null {
  return read<string | null>('recovery:' + boardId, null)
}

export function setRecoveryKey(boardId: string, key: string | null) {
  write('recovery:' + boardId, key)
}

export interface SavedLink {
  id: string
  url: string
  permission: 'read' | 'write'
  createdAt: string
}

export function getSavedLinks(boardId: string): SavedLink[] {
  return read<SavedLink[]>('links:' + boardId, [])
}

export function saveLink(boardId: string, link: SavedLink) {
  const list = getSavedLinks(boardId).filter((l) => l.id !== link.id)
  write('links:' + boardId, [link, ...list].slice(0, 20))
}

export function forgetLink(boardId: string, linkId: string) {
  write(
    'links:' + boardId,
    getSavedLinks(boardId).filter((l) => l.id !== linkId),
  )
}

/** Guest boards created in this browser (for the "recent boards" list). */
export interface RecentBoard {
  id: string
  title: string
  openedAt: string
}

export function getRecentBoards(): RecentBoard[] {
  return read<RecentBoard[]>('recent', [])
}

export function rememberBoard(b: { id: string; title: string }) {
  const list = getRecentBoards().filter((x) => x.id !== b.id)
  write('recent', [{ id: b.id, title: b.title, openedAt: new Date().toISOString() }, ...list].slice(0, 12))
}

export function forgetBoard(id: string) {
  write(
    'recent',
    getRecentBoards().filter((x) => x.id !== id),
  )
  setRecoveryKey(id, null)
  write('links:' + id, null)
}

export type GridMode = 'dots' | 'lines' | 'none'

export function getGridMode(): GridMode {
  const v = read<GridMode>('grid', 'dots')
  return v === 'lines' || v === 'none' ? v : 'dots'
}

export function setGridMode(m: GridMode) {
  write('grid', m)
}

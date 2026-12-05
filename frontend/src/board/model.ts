// The structured drawing model. Every object on a board has a stable id and
// typed properties; the canvas is never treated as a flat bitmap.

export const SHAPE_TYPES = ['path', 'rect', 'ellipse', 'line', 'arrow', 'text', 'sticky'] as const
export type ShapeType = (typeof SHAPE_TYPES)[number]

export interface ShapeBase {
  id: string
  type: ShapeType
  /** Position of the shape's origin in board coordinates. */
  x: number
  y: number
  rotation: number
  /** Stacking order; higher is drawn on top. */
  z: number
  stroke: string
  strokeWidth: number
  fill: string
  opacity: number
}

/** Freehand stroke; points are relative to (x, y). */
export interface PathShape extends ShapeBase {
  type: 'path'
  points: number[]
}

export interface BoxShape extends ShapeBase {
  type: 'rect' | 'ellipse'
  width: number
  height: number
}

/** Straight line or arrow from (x, y) to (x + points[2], y + points[3]). */
export interface LineShape extends ShapeBase {
  type: 'line' | 'arrow'
  points: number[]
}

export interface TextShape extends ShapeBase {
  type: 'text'
  text: string
  fontSize: number
  width: number
}

export interface StickyShape extends ShapeBase {
  type: 'sticky'
  text: string
  fontSize: number
  width: number
  height: number
}

export type Shape = PathShape | BoxShape | LineShape | TextShape | StickyShape

/** A shape before it is inserted (id and z are assigned by the document). */
export type NewShape = DistributiveOmit<Shape, 'id' | 'z'> & { id?: string; z?: number }
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

export const COLOR_RE = /^#[0-9a-fA-F]{6}$|^transparent$/

export const PALETTE = [
  '#0f172a',
  '#64748b',
  '#e11d48',
  '#ea580c',
  '#ca8a04',
  '#16a34a',
  '#0891b2',
  '#2563eb',
  '#7c3aed',
  '#db2777',
  '#ffffff',
]
export const FILLS = [
  'transparent',
  '#fef08a',
  '#bbf7d0',
  '#bfdbfe',
  '#fecaca',
  '#e9d5ff',
  '#fed7aa',
  '#ffffff',
]
export const STICKY_COLORS = ['#fef08a', '#fbcfe8', '#bbf7d0', '#bfdbfe', '#fed7aa', '#e9d5ff']

const LIMIT = 1e6
const MAX_POINTS = 20_000
export const MAX_TEXT = 10_000

function num(v: unknown, fallback: number, min = -LIMIT, max = LIMIT): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback
}

function color(v: unknown, fallback: string): string {
  return typeof v === 'string' && COLOR_RE.test(v) ? v : fallback
}

function points(v: unknown): number[] {
  if (!Array.isArray(v)) return []
  const out: number[] = []
  for (let i = 0; i < v.length && i < MAX_POINTS; i++) out.push(num(v[i], 0))
  return out.length % 2 === 0 ? out : out.slice(0, -1)
}

/**
 * Converts untrusted data (from the shared document, the clipboard or a
 * snapshot) into a valid Shape, or null. A malicious collaborator can write
 * arbitrary values into the Yjs document, so every value is validated before
 * it is rendered or exported.
 */
export function sanitizeShape(raw: Record<string, unknown>): Shape | null {
  const type = raw.type
  if (typeof type !== 'string' || !(SHAPE_TYPES as readonly string[]).includes(type)) return null
  const id = typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(raw.id) ? raw.id : null
  if (!id) return null
  const base = {
    id,
    x: num(raw.x, 0),
    y: num(raw.y, 0),
    rotation: num(raw.rotation, 0, -360, 360),
    z: num(raw.z, 0, -1e9, 1e9),
    stroke: color(raw.stroke, '#0f172a'),
    strokeWidth: num(raw.strokeWidth, 2, 0, 200),
    fill: color(raw.fill, 'transparent'),
    opacity: num(raw.opacity, 1, 0.05, 1),
  }
  const text = typeof raw.text === 'string' ? raw.text.slice(0, MAX_TEXT) : ''
  switch (type) {
    case 'path':
      return { ...base, type, points: points(raw.points) }
    case 'rect':
    case 'ellipse':
      return { ...base, type, width: num(raw.width, 100, 1), height: num(raw.height, 100, 1) }
    case 'line':
    case 'arrow': {
      const p = points(raw.points)
      return { ...base, type, points: p.length >= 4 ? p.slice(0, 4) : [0, 0, 100, 0] }
    }
    case 'text':
      return { ...base, type, text, fontSize: num(raw.fontSize, 24, 6, 400), width: num(raw.width, 240, 20) }
    case 'sticky':
      return {
        ...base,
        type,
        text,
        fontSize: num(raw.fontSize, 20, 6, 400),
        width: num(raw.width, 200, 40),
        height: num(raw.height, 200, 40),
      }
  }
  return null
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

function rotatePoint(px: number, py: number, ox: number, oy: number, deg: number): [number, number] {
  if (!deg) return [px, py]
  const r = (deg * Math.PI) / 180
  const c = Math.cos(r)
  const s = Math.sin(r)
  const dx = px - ox
  const dy = py - oy
  return [ox + dx * c - dy * s, oy + dx * s + dy * c]
}

/** Approximate line height used for text bounds (matches Konva's default). */
export function textHeight(s: TextShape): number {
  const lines = Math.max(1, s.text.split('\n').length)
  return lines * s.fontSize * 1.2
}

/** Axis-aligned bounding box of a shape in board coordinates. */
export function shapeBounds(s: Shape): Rect {
  let local: number[] // corner/point coordinates relative to (x, y)
  const pad = s.strokeWidth / 2
  switch (s.type) {
    case 'path':
    case 'line':
    case 'arrow':
      local = s.points.length ? s.points : [0, 0]
      break
    case 'rect':
    case 'ellipse':
    case 'sticky':
      local = [0, 0, s.width, 0, s.width, s.height, 0, s.height]
      break
    case 'text':
      local = [0, 0, s.width, 0, s.width, textHeight(s), 0, textHeight(s)]
      break
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < local.length; i += 2) {
    const [px, py] = rotatePoint(s.x + local[i], s.y + local[i + 1], s.x, s.y, s.rotation)
    minX = Math.min(minX, px)
    minY = Math.min(minY, py)
    maxX = Math.max(maxX, px)
    maxY = Math.max(maxY, py)
  }
  return { x: minX - pad, y: minY - pad, width: maxX - minX + 2 * pad, height: maxY - minY + 2 * pad }
}

/** Bounding box of many shapes, or null for none. */
export function unionBounds(shapes: Shape[]): Rect | null {
  if (!shapes.length) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const s of shapes) {
    const b = shapeBounds(s)
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.width)
    maxY = Math.max(maxY, b.y + b.height)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

/** Normalizes a drag rectangle so width/height are positive. */
export function normalizeRect(x1: number, y1: number, x2: number, y2: number): Rect {
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }
}

export interface Viewport {
  x: number
  y: number
  scale: number
}

export const MIN_SCALE = 0.1
export const MAX_SCALE = 8

export function clampScale(s: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s))
}

/** Viewport that fits `bounds` into a screen of the given size. */
export function fitViewport(bounds: Rect | null, width: number, height: number, padding = 64): Viewport {
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return { x: width / 2, y: height / 2, scale: 1 }
  const scale = clampScale(
    Math.min((width - padding * 2) / bounds.width, (height - padding * 2) / bounds.height, 2),
  )
  return {
    scale,
    x: width / 2 - (bounds.x + bounds.width / 2) * scale,
    y: height / 2 - (bounds.y + bounds.height / 2) * scale,
  }
}

/** Zooms around a screen point so that point stays fixed. */
export function zoomAt(v: Viewport, screenX: number, screenY: number, nextScale: number): Viewport {
  const scale = clampScale(nextScale)
  const bx = (screenX - v.x) / v.scale
  const by = (screenY - v.y) / v.scale
  return { scale, x: screenX - bx * scale, y: screenY - by * scale }
}

export function screenToBoard(v: Viewport, sx: number, sy: number) {
  return { x: (sx - v.x) / v.scale, y: (sy - v.y) / v.scale }
}

export function boardToScreen(v: Viewport, bx: number, by: number) {
  return { x: bx * v.scale + v.x, y: by * v.scale + v.y }
}

/** Random, URL-safe object id. */
export function newId(): string {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  return Array.from(
    bytes,
    (b) => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'[b & 63],
  ).join('')
}

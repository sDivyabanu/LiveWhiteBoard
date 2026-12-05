import * as Y from 'yjs'
import { MAX_TEXT, newId, sanitizeShape, type NewShape, type Shape } from './model'

/**
 * Yjs document layout
 *
 *   doc.getMap('objects'): Y.Map<id, Y.Map<prop, value>>
 *     each object is its own Y.Map, so concurrent edits to *different*
 *     properties (one user moves a shape while another recolors it) merge
 *     instead of overwriting each other;
 *     'text' is a Y.Text, so two people can type in the same note at once;
 *     'points' is an immutable array value, replaced as a whole (a stroke is
 *     only written once, when it is finished).
 *
 * Presence (cursors, in-progress strokes, selections) is *not* stored here:
 * it travels through Liveblocks presence and never becomes document state.
 */

/** Transaction origin for edits made by this client (tracked by undo). */
export const LOCAL_ORIGIN = { source: 'local-user' }
/** Origin for restoring snapshots into an empty document (not undoable). */
export const RESTORE_ORIGIN = { source: 'restore' }

type ObjectMap = Y.Map<unknown>

export class BoardDoc {
  readonly doc: Y.Doc
  readonly objects: Y.Map<ObjectMap>
  readonly undoManager: Y.UndoManager
  /** When true, every mutation is ignored (read-only participants). */
  readOnly = false

  constructor(doc: Y.Doc) {
    this.doc = doc
    this.objects = doc.getMap<ObjectMap>('objects')
    this.undoManager = new Y.UndoManager(this.objects, {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
      captureTimeout: 400,
    })
  }

  setReadOnly(value: boolean) {
    this.readOnly = value
  }

  destroy() {
    this.undoManager.destroy()
  }

  private transact(fn: () => void) {
    if (this.readOnly) return
    this.doc.transact(fn, LOCAL_ORIGIN)
  }

  /** All valid shapes sorted by stacking order. */
  list(): Shape[] {
    const out: Shape[] = []
    this.objects.forEach((m, id) => {
      const s = this.toShape(id, m)
      if (s) out.push(s)
    })
    return out.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1))
  }

  get(id: string): Shape | null {
    const m = this.objects.get(id)
    return m instanceof Y.Map ? this.toShape(id, m) : null
  }

  private toShape(id: string, m: unknown): Shape | null {
    if (!(m instanceof Y.Map)) return null
    const raw: Record<string, unknown> = { id }
    m.forEach((v, k) => {
      raw[k] = v instanceof Y.Text ? v.toString() : v
    })
    return sanitizeShape(raw)
  }

  get size(): number {
    return this.objects.size
  }

  private topZ(): number {
    let max = 0
    this.objects.forEach((m) => {
      const z = m instanceof Y.Map ? m.get('z') : undefined
      if (typeof z === 'number' && z > max) max = z
    })
    return max
  }

  private bottomZ(): number {
    let min = 0
    this.objects.forEach((m) => {
      const z = m instanceof Y.Map ? m.get('z') : undefined
      if (typeof z === 'number' && z < min) min = z
    })
    return min
  }

  private writeShape(id: string, shape: Record<string, unknown>) {
    const m = new Y.Map<unknown>()
    for (const [k, v] of Object.entries(shape)) {
      if (k === 'id') continue
      if (k === 'text') {
        const t = new Y.Text()
        t.insert(0, String(v ?? '').slice(0, MAX_TEXT))
        m.set('text', t)
      } else m.set(k, v)
    }
    this.objects.set(id, m)
  }

  /** Inserts a shape on top and returns its id. */
  add(shape: NewShape): string {
    const id = shape.id ?? newId()
    this.transact(() => {
      this.writeShape(id, { ...shape, z: shape.z ?? this.topZ() + 1 })
    })
    return id
  }

  /**
   * Updates only the given properties. Unchanged values are not written, so
   * a concurrent edit of another property is never clobbered.
   */
  update(id: string, patch: Record<string, unknown>) {
    this.updateMany([[id, patch]])
  }

  updateMany(patches: [string, Record<string, unknown>][]) {
    this.transact(() => {
      for (const [id, patch] of patches) {
        const m = this.objects.get(id)
        if (!(m instanceof Y.Map)) continue
        for (const [k, v] of Object.entries(patch)) {
          if (k === 'id' || k === 'type') continue
          if (k === 'text') {
            const t = m.get('text')
            if (t instanceof Y.Text) applyTextDiff(t, String(v))
            continue
          }
          const cur = m.get(k)
          if (Array.isArray(v) ? JSON.stringify(cur) !== JSON.stringify(v) : cur !== v) m.set(k, v)
        }
      }
    })
  }

  remove(ids: string[]) {
    this.transact(() => {
      for (const id of ids) this.objects.delete(id)
    })
  }

  /** The collaborative text of a text or sticky object. */
  text(id: string): Y.Text | null {
    const m = this.objects.get(id)
    const t = m instanceof Y.Map ? m.get('text') : null
    return t instanceof Y.Text ? t : null
  }

  setText(id: string, value: string) {
    const t = this.text(id)
    if (!t) return
    this.transact(() => applyTextDiff(t, value.slice(0, MAX_TEXT)))
  }

  bringToFront(ids: string[]) {
    let z = this.topZ()
    this.updateMany(this.sortedByZ(ids).map((id) => [id, { z: ++z }]))
  }

  sendToBack(ids: string[]) {
    let z = this.bottomZ()
    this.updateMany(
      this.sortedByZ(ids)
        .reverse()
        .map((id) => [id, { z: --z }]),
    )
  }

  /** Moves each shape one step up/down past its nearest neighbour. */
  shift(ids: string[], dir: 1 | -1) {
    const all = this.list()
    const set = new Set(ids)
    const patches: [string, Record<string, unknown>][] = []
    const order = dir === 1 ? [...all].reverse() : all
    for (const s of order) {
      if (!set.has(s.id)) continue
      const idx = all.findIndex((x) => x.id === s.id)
      const neighbour = all[idx + dir]
      if (!neighbour || set.has(neighbour.id)) continue
      const beyond = all[idx + 2 * dir]
      const z = beyond ? (neighbour.z + beyond.z) / 2 : neighbour.z + dir
      patches.push([s.id, { z }])
    }
    this.updateMany(patches)
  }

  private sortedByZ(ids: string[]): string[] {
    const set = new Set(ids)
    return this.list()
      .filter((s) => set.has(s.id))
      .map((s) => s.id)
  }

  /** Inserts copies of shapes (offset), returning the new ids. */
  insertCopies(shapes: Shape[], dx = 24, dy = 24): string[] {
    const ids: string[] = []
    this.transact(() => {
      let z = this.topZ()
      for (const s of [...shapes].sort((a, b) => a.z - b.z)) {
        const id = newId()
        ids.push(id)
        this.writeShape(id, { ...s, id, x: s.x + dx, y: s.y + dy, z: ++z })
      }
    })
    return ids
  }

  /**
   * Replaces the whole board with `shapes` (version restore). Objects that
   * still exist keep their identity and only changed properties are written.
   */
  replaceAll(shapes: Shape[]) {
    this.transact(() => {
      const keep = new Set(shapes.map((s) => s.id))
      for (const id of [...this.objects.keys()]) if (!keep.has(id)) this.objects.delete(id)
      for (const s of shapes) {
        const m = this.objects.get(s.id)
        if (m instanceof Y.Map && m.get('type') === s.type) {
          for (const [k, v] of Object.entries(s)) {
            if (k === 'id') continue
            if (k === 'text') {
              const t = m.get('text')
              if (t instanceof Y.Text) applyTextDiff(t, String(v))
            } else if (JSON.stringify(m.get(k)) !== JSON.stringify(v)) m.set(k, v)
          }
        } else this.writeShape(s.id, s as unknown as Record<string, unknown>)
      }
    })
  }

  undo() {
    if (!this.readOnly) this.undoManager.undo()
  }

  redo() {
    if (!this.readOnly) this.undoManager.redo()
  }

  /** Ends the current undo step so the next edit becomes a separate one. */
  checkpoint() {
    this.undoManager.stopCapturing()
  }
}

/**
 * Applies the minimal edit that turns `ytext` into `next`: one deletion and
 * one insertion between the common prefix and suffix. Using a diff (instead
 * of replacing the whole string) lets concurrent typing merge.
 */
export function applyTextDiff(ytext: Y.Text, next: string) {
  const prev = ytext.toString()
  if (prev === next) return
  let start = 0
  while (start < prev.length && start < next.length && prev[start] === next[start]) start++
  let end = 0
  while (
    end < prev.length - start &&
    end < next.length - start &&
    prev[prev.length - 1 - end] === next[next.length - 1 - end]
  )
    end++
  const del = prev.length - start - end
  if (del > 0) ytext.delete(start, del)
  const ins = next.slice(start, next.length - end)
  if (ins) ytext.insert(start, ins)
}

/** Decodes the shapes contained in a snapshot (a full Yjs update). */
export function shapesFromUpdate(update: Uint8Array): Shape[] {
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, update)
    const bd = new BoardDoc(doc)
    const list = bd.list()
    bd.destroy()
    return list
  } finally {
    doc.destroy()
  }
}

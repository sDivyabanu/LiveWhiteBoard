import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { BoardDoc, applyTextDiff, shapesFromUpdate } from './boardDoc'
import type { NewShape } from './model'

const rect: NewShape = {
  type: 'rect',
  x: 10,
  y: 20,
  width: 100,
  height: 50,
  rotation: 0,
  stroke: '#0f172a',
  strokeWidth: 2,
  fill: 'transparent',
  opacity: 1,
}

const sticky: NewShape = {
  type: 'sticky',
  x: 0,
  y: 0,
  width: 200,
  height: 200,
  rotation: 0,
  stroke: '#0f172a',
  strokeWidth: 0,
  fill: '#fef08a',
  opacity: 1,
  text: 'hello',
  fontSize: 20,
}

/** Two clients whose documents exchange every update, like Liveblocks does. */
function connectedPair() {
  const d1 = new Y.Doc()
  const d2 = new Y.Doc()
  d1.on('update', (u: Uint8Array, origin: unknown) => origin !== 'remote' && Y.applyUpdate(d2, u, 'remote'))
  d2.on('update', (u: Uint8Array, origin: unknown) => origin !== 'remote' && Y.applyUpdate(d1, u, 'remote'))
  return [new BoardDoc(d1), new BoardDoc(d2)] as const
}

/** Two clients that edit offline and then exchange their states. */
function partitionedPair() {
  const d1 = new Y.Doc()
  const d2 = new Y.Doc()
  const sync = () => {
    Y.applyUpdate(d2, Y.encodeStateAsUpdate(d1, Y.encodeStateVector(d2)))
    Y.applyUpdate(d1, Y.encodeStateAsUpdate(d2, Y.encodeStateVector(d1)))
  }
  return { a: new BoardDoc(d1), b: new BoardDoc(d2), sync }
}

describe('BoardDoc', () => {
  it('adds, updates and removes structured objects with stable ids', () => {
    const bd = new BoardDoc(new Y.Doc())
    const id = bd.add(rect)
    expect(bd.get(id)).toMatchObject({ id, type: 'rect', x: 10, width: 100 })
    bd.update(id, { x: 42, stroke: '#e11d48' })
    expect(bd.get(id)).toMatchObject({ id, x: 42, stroke: '#e11d48', width: 100 })
    bd.remove([id])
    expect(bd.list()).toEqual([])
  })

  it('stacks new objects on top and supports layer ordering', () => {
    const bd = new BoardDoc(new Y.Doc())
    const a = bd.add(rect)
    const b = bd.add(rect)
    const c = bd.add(rect)
    expect(bd.list().map((s) => s.id)).toEqual([a, b, c])
    bd.bringToFront([a])
    expect(bd.list().map((s) => s.id)).toEqual([b, c, a])
    bd.sendToBack([a])
    expect(bd.list().map((s) => s.id)).toEqual([a, b, c])
    bd.shift([a], 1)
    expect(bd.list().map((s) => s.id)).toEqual([b, a, c])
    bd.shift([a], -1)
    expect(bd.list().map((s) => s.id)).toEqual([a, b, c])
  })

  it('undoes and redoes local changes', () => {
    const bd = new BoardDoc(new Y.Doc())
    const id = bd.add(rect)
    bd.checkpoint()
    bd.update(id, { x: 500 })
    bd.checkpoint()
    bd.undo()
    expect(bd.get(id)?.x).toBe(10)
    bd.undo()
    expect(bd.get(id)).toBeNull()
    bd.redo()
    bd.redo()
    expect(bd.get(id)?.x).toBe(500)
  })

  it('undo never reverts other participants’ edits', () => {
    const [mine, theirs] = connectedPair()
    const id = mine.add(rect)
    mine.checkpoint()
    theirs.update(id, { fill: '#bbf7d0' })
    mine.update(id, { x: 300 })
    mine.checkpoint()
    mine.undo()
    expect(mine.get(id)).toMatchObject({ x: 10, fill: '#bbf7d0' })
  })

  it('ignores all mutations when read-only', () => {
    const bd = new BoardDoc(new Y.Doc())
    const id = bd.add(rect)
    bd.readOnly = true
    bd.update(id, { x: 999 })
    bd.remove([id])
    bd.add(rect)
    bd.undo()
    expect(bd.list()).toHaveLength(1)
    expect(bd.get(id)?.x).toBe(10)
  })

  it('duplicates objects with new ids and an offset', () => {
    const bd = new BoardDoc(new Y.Doc())
    const id = bd.add(sticky)
    const [copy] = bd.insertCopies([bd.get(id)!])
    expect(copy).not.toBe(id)
    expect(bd.get(copy)).toMatchObject({ x: 24, y: 24, text: 'hello' })
  })

  it('rejects invalid data written by a malicious collaborator', () => {
    const doc = new Y.Doc()
    const bd = new BoardDoc(doc)
    const evil = new Y.Map<unknown>()
    evil.set('type', 'script')
    doc.getMap('objects').set('bad', evil)
    const weird = new Y.Map<unknown>()
    for (const [k, v] of Object.entries({
      type: 'rect',
      x: 'NaN',
      y: Infinity,
      width: -5,
      height: 1e12,
      stroke: 'red;x',
      fill: 'url(javascript:1)',
    }))
      weird.set(k, v)
    doc.getMap('objects').set('weird', weird)
    const list = bd.list()
    expect(list.map((s) => s.id)).toEqual(['weird'])
    expect(list[0]).toMatchObject({
      x: 0,
      y: 0,
      width: 1,
      height: 1e6,
      stroke: '#0f172a',
      fill: 'transparent',
    })
  })
})

describe('real-time merge semantics', () => {
  it('propagates creation, movement and deletion between clients', () => {
    const [a, b] = connectedPair()
    const id = a.add(rect)
    expect(b.get(id)).toMatchObject({ x: 10 })
    b.update(id, { x: 77, y: 88 })
    expect(a.get(id)).toMatchObject({ x: 77, y: 88 })
    a.remove([id])
    expect(b.list()).toHaveLength(0)
  })

  it('merges concurrent edits to different properties of the same object', () => {
    const { a, b, sync } = partitionedPair()
    const id = a.add(rect)
    sync()
    a.update(id, { x: 400 }) // user A moves it
    b.update(id, { fill: '#bfdbfe', stroke: '#2563eb' }) // user B recolors it at the same time
    sync()
    for (const bd of [a, b]) expect(bd.get(id)).toMatchObject({ x: 400, fill: '#bfdbfe', stroke: '#2563eb' })
  })

  it('converges when both clients edit the same property concurrently', () => {
    const { a, b, sync } = partitionedPair()
    const id = a.add(rect)
    sync()
    a.update(id, { x: 1 })
    b.update(id, { x: 2 })
    sync()
    expect(a.get(id)?.x).toBe(b.get(id)?.x)
  })

  it('merges simultaneous typing in the same note', () => {
    const { a, b, sync } = partitionedPair()
    const id = a.add({ ...sticky, text: 'plan' })
    sync()
    a.setText(id, 'Q3 plan')
    b.setText(id, 'plan: ship it')
    sync()
    expect(a.get(id)?.type === 'sticky' && a.get(id)).toBeTruthy()
    const text = (a.get(id) as { text: string }).text
    expect(text).toBe((b.get(id) as { text: string }).text)
    expect(text).toContain('Q3 ')
    expect(text).toContain(': ship it')
  })

  it('keeps concurrently created objects from both clients', () => {
    const { a, b, sync } = partitionedPair()
    a.add(rect)
    b.add(sticky)
    sync()
    expect(a.list()).toHaveLength(2)
    expect(b.list()).toHaveLength(2)
  })

  it('a deletion wins over a concurrent edit of the deleted object', () => {
    const { a, b, sync } = partitionedPair()
    const id = a.add(rect)
    sync()
    a.remove([id])
    b.update(id, { x: 5 })
    sync()
    expect(a.get(id)).toBeNull()
    expect(b.get(id)).toBeNull()
  })
})

describe('snapshots', () => {
  it('round-trips a full document update and restores a version', () => {
    const bd = new BoardDoc(new Y.Doc())
    const keep = bd.add(rect)
    const old = Y.encodeStateAsUpdate(bd.doc)
    bd.update(keep, { x: 999 })
    bd.add(sticky)
    const shapes = shapesFromUpdate(old)
    expect(shapes).toHaveLength(1)
    bd.replaceAll(shapes)
    expect(bd.list()).toHaveLength(1)
    expect(bd.get(keep)?.x).toBe(10)
  })

  it('applying a snapshot to a document that already has it changes nothing', () => {
    const bd = new BoardDoc(new Y.Doc())
    bd.add(rect)
    const snap = Y.encodeStateAsUpdate(bd.doc)
    const before = JSON.stringify(bd.list())
    Y.applyUpdate(bd.doc, snap)
    expect(JSON.stringify(bd.list())).toBe(before)
  })
})

describe('applyTextDiff', () => {
  it.each([
    ['', 'abc'],
    ['abc', ''],
    ['hello world', 'hello brave world'],
    ['abcdef', 'abXYef'],
    ['same', 'same'],
    ['aaa', 'aaaa'],
  ])('%j -> %j', (from, to) => {
    const t = new Y.Doc().getText('t')
    t.insert(0, from)
    applyTextDiff(t, to)
    expect(t.toString()).toBe(to)
  })
})

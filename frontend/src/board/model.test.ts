import { describe, expect, it } from 'vitest'
import { escapeXml, exportArea, safeFileName, toSVG } from './exporters'
import {
  boardToScreen,
  fitViewport,
  normalizeRect,
  sanitizeShape,
  screenToBoard,
  shapeBounds,
  unionBounds,
  zoomAt,
  type Shape,
} from './model'

const base = { rotation: 0, z: 1, stroke: '#0f172a', strokeWidth: 2, fill: 'transparent', opacity: 1 }

describe('geometry', () => {
  it('computes bounds for boxes, paths and rotated shapes', () => {
    const r = shapeBounds({
      ...base,
      id: 'r',
      type: 'rect',
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      strokeWidth: 0,
    })
    expect(r).toEqual({ x: 10, y: 20, width: 100, height: 50 })
    const p = shapeBounds({
      ...base,
      id: 'p',
      type: 'path',
      x: 5,
      y: 5,
      points: [0, 0, 10, 20, -5, 3],
      strokeWidth: 0,
    })
    expect(p).toEqual({ x: 0, y: 5, width: 15, height: 20 })
    const rot = shapeBounds({
      ...base,
      id: 'q',
      type: 'rect',
      x: 0,
      y: 0,
      width: 100,
      height: 0,
      rotation: 90,
      strokeWidth: 0,
    })
    expect(rot.width).toBeCloseTo(0)
    expect(rot.height).toBeCloseTo(100)
  })

  it('unions bounds and handles empty input', () => {
    expect(unionBounds([])).toBeNull()
    const u = unionBounds([
      { ...base, id: 'a', type: 'rect', x: 0, y: 0, width: 10, height: 10, strokeWidth: 0 },
      { ...base, id: 'b', type: 'rect', x: 90, y: 40, width: 10, height: 10, strokeWidth: 0 },
    ])
    expect(u).toEqual({ x: 0, y: 0, width: 100, height: 50 })
  })

  it('normalizes drag rectangles in any direction', () => {
    expect(normalizeRect(50, 60, 10, 20)).toEqual({ x: 10, y: 20, width: 40, height: 40 })
  })

  it('zooms around the cursor and converts coordinates both ways', () => {
    const v = { x: 100, y: 50, scale: 1 }
    const z = zoomAt(v, 300, 200, 2)
    const before = screenToBoard(v, 300, 200)
    const after = screenToBoard(z, 300, 200)
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
    const p = boardToScreen(z, 12, 34)
    expect(screenToBoard(z, p.x, p.y)).toEqual({ x: 12, y: 34 })
    expect(zoomAt(v, 0, 0, 1000).scale).toBe(8)
  })

  it('fits content to the screen', () => {
    const v = fitViewport({ x: 0, y: 0, width: 1000, height: 500 }, 1128, 628)
    expect(v.scale).toBeCloseTo(1)
    const center = screenToBoard(v, 1128 / 2, 628 / 2)
    expect(center.x).toBeCloseTo(500)
    expect(center.y).toBeCloseTo(250)
  })
})

describe('sanitizeShape', () => {
  it('rejects unknown types and unsafe ids', () => {
    expect(sanitizeShape({ id: 'a', type: 'iframe' })).toBeNull()
    expect(sanitizeShape({ id: '<img>', type: 'rect' })).toBeNull()
  })

  it('clamps numbers and replaces invalid colors', () => {
    const s = sanitizeShape({
      id: 'a',
      type: 'text',
      x: 'x',
      fontSize: 1e9,
      stroke: 'javascript:alert(1)',
      text: 42,
    })
    expect(s).toMatchObject({ x: 0, fontSize: 400, stroke: '#0f172a', text: '' })
  })

  it('drops odd point counts and caps line points', () => {
    expect(sanitizeShape({ id: 'p', type: 'path', points: [1, 2, 3] })).toMatchObject({ points: [1, 2] })
    expect(sanitizeShape({ id: 'l', type: 'line', points: [] })).toMatchObject({ points: [0, 0, 100, 0] })
  })
})

describe('SVG export', () => {
  const shapes: Shape[] = [
    { ...base, id: 'r', type: 'rect', x: 0, y: 0, width: 100, height: 50, fill: '#fef08a' },
    {
      ...base,
      id: 't',
      type: 'text',
      x: 10,
      y: 80,
      text: '<script>alert(1)</script>\nline 2',
      fontSize: 20,
      width: 200,
    },
    { ...base, id: 'a', type: 'arrow', x: 0, y: 0, points: [0, 0, 50, 50] },
    { ...base, id: 'p', type: 'path', x: 0, y: 0, points: [0, 0, 10, 10, 20, 0] },
    { ...base, id: 'e', type: 'ellipse', x: 0, y: 0, width: 40, height: 20 },
    {
      ...base,
      id: 's',
      type: 'sticky',
      x: 200,
      y: 0,
      width: 200,
      height: 200,
      text: 'todo',
      fontSize: 20,
      fill: '#fef08a',
    },
    { ...base, id: 'l', type: 'line', x: 0, y: 0, points: [0, 0, 30, 0] },
  ]

  it('produces a standalone vector document with every shape', () => {
    const svg = toSVG(shapes)
    expect(svg.startsWith('<?xml')).toBe(true)
    for (const tag of ['<rect', '<ellipse', '<path', '<line', '<polygon', '<text']) expect(svg).toContain(tag)
    expect(svg).toContain('line 2')
    expect(svg).toContain('todo')
  })

  it('escapes user text so exported SVG cannot run scripts', () => {
    const svg = toSVG(shapes)
    expect(svg).not.toContain('<script>')
    expect(svg).toContain('&lt;script&gt;')
    expect(escapeXml(`"'&`)).toBe('&quot;&apos;&amp;')
  })

  it('computes the export area and safe file names', () => {
    expect(exportArea([])).toBeNull()
    expect(exportArea([shapes[0]], 10)).toEqual({ x: -11, y: -11, width: 122, height: 72 })
    expect(safeFileName('My plan / Q3?')).toBe('My-plan-Q3')
    expect(safeFileName('???')).toBe('whiteboard')
  })
})

import { CLIP_PREFIX, parseShapes, serializeShapes } from './clipboard'
import type { Shape } from './model'

const rect: Shape = {
  id: 'a',
  type: 'rect',
  x: 10,
  y: 20,
  width: 100,
  height: 50,
  rotation: 0,
  z: 1,
  stroke: '#0f172a',
  fill: 'transparent',
  strokeWidth: 4,
  opacity: 1,
}

describe('clipboard', () => {
  it('round-trips shapes', () => {
    expect(parseShapes(serializeShapes([rect]))).toEqual([rect])
  })

  it('ignores foreign clipboard text', () => {
    expect(parseShapes('hello')).toBeNull()
    expect(parseShapes(CLIP_PREFIX + '{not json')).toBeNull()
    expect(parseShapes(CLIP_PREFIX + '{"a":1}')).toBeNull()
  })

  it('drops invalid objects and unknown properties', () => {
    const text = CLIP_PREFIX + JSON.stringify([{ ...rect, evil: '<script>' }, { type: 'nope' }, null, 5])
    const out = parseShapes(text)
    expect(out).toHaveLength(1)
    expect(out?.[0]).not.toHaveProperty('evil')
  })
})

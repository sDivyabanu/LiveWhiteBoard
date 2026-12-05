import { unionBounds, type Rect, type Shape } from './model'

/** Escapes text for safe inclusion in SVG/XML. */
export function escapeXml(s: string): string {
  return s.replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!,
  )
}

const n = (v: number) => Math.round(v * 100) / 100

function pathD(points: number[]): string {
  if (points.length < 2) return ''
  let d = `M${n(points[0])} ${n(points[1])}`
  for (let i = 2; i < points.length; i += 2) d += ` L${n(points[i])} ${n(points[i + 1])}`
  return d
}

function fillAttr(fill: string) {
  return fill === 'transparent' ? 'none' : fill
}

function textLines(text: string, x: number, y: number, size: number, color: string, extra = ''): string {
  return text
    .split('\n')
    .map(
      (line, i) =>
        `<text x="${n(x)}" y="${n(y + size * (i + 1))}" font-family="Inter, Arial, sans-serif" font-size="${n(size)}" fill="${color}"${extra}>${escapeXml(line)}</text>`,
    )
    .join('')
}

function shapeSVG(s: Shape): string {
  const common = `stroke="${s.stroke}" stroke-width="${n(s.strokeWidth)}" opacity="${n(s.opacity)}"`
  const t = `transform="translate(${n(s.x)} ${n(s.y)}) rotate(${n(s.rotation)})"`
  switch (s.type) {
    case 'path':
      return `<path ${t} d="${pathD(s.points)}" fill="none" ${common} stroke-linecap="round" stroke-linejoin="round"/>`
    case 'rect':
      return `<rect ${t} width="${n(s.width)}" height="${n(s.height)}" rx="4" fill="${fillAttr(s.fill)}" ${common}/>`
    case 'ellipse':
      return `<ellipse ${t} cx="${n(s.width / 2)}" cy="${n(s.height / 2)}" rx="${n(s.width / 2)}" ry="${n(s.height / 2)}" fill="${fillAttr(s.fill)}" ${common}/>`
    case 'line':
      return `<line ${t} x1="${n(s.points[0])}" y1="${n(s.points[1])}" x2="${n(s.points[2])}" y2="${n(s.points[3])}" ${common} stroke-linecap="round"/>`
    case 'arrow': {
      const [x1, y1, x2, y2] = s.points
      const ang = Math.atan2(y2 - y1, x2 - x1)
      const len = Math.max(10, s.strokeWidth * 4)
      const p1 = [x2 - len * Math.cos(ang - Math.PI / 7), y2 - len * Math.sin(ang - Math.PI / 7)]
      const p2 = [x2 - len * Math.cos(ang + Math.PI / 7), y2 - len * Math.sin(ang + Math.PI / 7)]
      return (
        `<g ${t} opacity="${n(s.opacity)}"><line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${s.stroke}" stroke-width="${n(s.strokeWidth)}" stroke-linecap="round"/>` +
        `<polygon points="${n(x2)},${n(y2)} ${n(p1[0])},${n(p1[1])} ${n(p2[0])},${n(p2[1])}" fill="${s.stroke}"/></g>`
      )
    }
    case 'text':
      return `<g ${t} opacity="${n(s.opacity)}">${textLines(s.text, 0, -s.fontSize * 0.15, s.fontSize, s.stroke)}</g>`
    case 'sticky':
      return (
        `<g ${t} opacity="${n(s.opacity)}"><rect width="${n(s.width)}" height="${n(s.height)}" rx="6" fill="${fillAttr(s.fill)}"/>` +
        `${textLines(s.text, 14, 8, s.fontSize, s.stroke)}</g>`
      )
  }
}

/** Renders shapes as a standalone SVG document (vector export). */
export function toSVG(shapes: Shape[], padding = 32): string {
  const b: Rect = unionBounds(shapes) ?? { x: 0, y: 0, width: 400, height: 300 }
  const x = b.x - padding
  const y = b.y - padding
  const w = b.width + padding * 2
  const h = b.height + padding * 2
  const body = [...shapes]
    .sort((a, c) => a.z - c.z)
    .map(shapeSVG)
    .join('\n  ')
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(x)} ${n(y)} ${n(w)} ${n(h)}" width="${n(w)}" height="${n(h)}">
  <rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="#ffffff"/>
  ${body}
</svg>
`
}

/** Area to export, in board coordinates (content bounds plus padding). */
export function exportArea(shapes: Shape[], padding = 32): Rect | null {
  const b = unionBounds(shapes)
  if (!b) return null
  return { x: b.x - padding, y: b.y - padding, width: b.width + padding * 2, height: b.height + padding * 2 }
}

export function safeFileName(title: string): string {
  return (
    title
      .replace(/[^\w\- ]+/g, '')
      .trim()
      .replace(/\s+/g, '-') || 'whiteboard'
  ).slice(0, 60)
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

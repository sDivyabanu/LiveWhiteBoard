import { exportArea, safeFileName, toSVG, downloadBlob } from './exporters'
import type { Shape } from './model'

export type ExportFormat = 'png' | 'svg' | 'pdf'

const MAX_PIXELS = 16_000_000

/** Rasterizes the SVG export onto a canvas at the given scale. */
async function svgToCanvas(
  svg: string,
  width: number,
  height: number,
  scale: number,
): Promise<HTMLCanvasElement> {
  // Keep very large boards within browser canvas limits.
  const s = Math.min(scale, Math.sqrt(MAX_PIXELS / Math.max(1, width * height)))
  const img = new Image()
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('Could not render the board'))
      img.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * s))
    canvas.height = Math.max(1, Math.round(height * s))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas is not available')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Export failed'))), 'image/png'),
  )
}

/**
 * Exports the whole board (not just the visible part). All formats are
 * produced from the same vector rendering, so they look identical.
 */
export async function exportBoard(shapes: Shape[], format: ExportFormat, title: string) {
  const name = safeFileName(title)
  const svg = toSVG(shapes)
  if (format === 'svg') {
    downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `${name}.svg`)
    return
  }
  const area = exportArea(shapes) ?? { x: 0, y: 0, width: 400, height: 300 }
  const canvas = await svgToCanvas(svg, area.width, area.height, 2)
  if (format === 'png') {
    downloadBlob(await canvasBlob(canvas), `${name}.png`)
    return
  }
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({
    orientation: area.width >= area.height ? 'landscape' : 'portrait',
    unit: 'px',
    format: [area.width, area.height],
    hotfixes: ['px_scaling'],
  })
  pdf.addImage(canvas, 'PNG', 0, 0, area.width, area.height, undefined, 'FAST')
  downloadBlob(pdf.output('blob'), `${name}.pdf`)
}

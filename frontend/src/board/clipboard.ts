import { sanitizeShape, type Shape } from './model'

/** Prefix that marks LiveWhiteBoard objects on the system clipboard. */
export const CLIP_PREFIX = 'lwb-shapes:'
const MAX_PASTE = 2000

let internal: Shape[] = []

export function serializeShapes(shapes: Shape[]): string {
  return CLIP_PREFIX + JSON.stringify(shapes)
}

/**
 * Parses clipboard text produced by serializeShapes. Every object is passed
 * through sanitizeShape, so pasted data from another page cannot inject
 * unexpected properties or oversized values into the shared document.
 */
export function parseShapes(text: string): Shape[] | null {
  if (!text.startsWith(CLIP_PREFIX)) return null
  try {
    const raw: unknown = JSON.parse(text.slice(CLIP_PREFIX.length))
    if (!Array.isArray(raw)) return null
    return raw
      .slice(0, MAX_PASTE)
      .map((r) => (r && typeof r === 'object' ? sanitizeShape(r as Record<string, unknown>) : null))
      .filter((s): s is Shape => s !== null)
  } catch {
    return null
  }
}

export async function copyShapes(shapes: Shape[]) {
  internal = shapes
  try {
    await navigator.clipboard?.writeText(serializeShapes(shapes))
  } catch {
    // The system clipboard may be unavailable (permissions, insecure context);
    // the in-memory copy still works within this tab.
  }
}

export async function readClipboardShapes(): Promise<Shape[]> {
  try {
    const text = await navigator.clipboard?.readText()
    const parsed = text ? parseShapes(text) : null
    if (parsed) return parsed
  } catch {
    // Fall back to the in-memory copy.
  }
  return internal
}

import { clampScale, type Viewport } from '../board/model'
import type { PresenceViewport } from './types'

/** The board-space rectangle visible in a viewport of the given screen size. */
export function visibleRect(v: Viewport, width: number, height: number): PresenceViewport {
  return { x: -v.x / v.scale, y: -v.y / v.scale, w: width / v.scale, h: height / v.scale }
}

/** A local viewport showing the same area another participant sees. */
export function viewportFor(target: PresenceViewport, width: number, height: number): Viewport {
  const scale = clampScale(Math.min(width / Math.max(1, target.w), height / Math.max(1, target.h)))
  const cx = target.x + target.w / 2
  const cy = target.y + target.h / 2
  return { scale, x: width / 2 - cx * scale, y: height / 2 - cy * scale }
}

/** Rounds a rect so presence updates are not sent for sub-pixel changes. */
export function roundRect(r: PresenceViewport): PresenceViewport {
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }
}

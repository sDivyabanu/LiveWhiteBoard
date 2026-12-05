import { create } from 'zustand'
import { getGridMode, setGridMode, type GridMode } from '../lib/storage'
import type { Viewport } from './model'

export type Tool =
  'select' | 'hand' | 'pencil' | 'eraser' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'text' | 'sticky'

/** Tools that modify the document (unavailable to read-only users). */
export const EDIT_TOOLS: ReadonlySet<Tool> = new Set([
  'pencil',
  'eraser',
  'rect',
  'ellipse',
  'line',
  'arrow',
  'text',
  'sticky',
])

export interface Style {
  stroke: string
  fill: string
  strokeWidth: number
  fontSize: number
  stickyColor: string
}

interface EditorState {
  tool: Tool
  style: Style
  selection: string[]
  viewport: Viewport
  editingTextId: string | null
  grid: GridMode
  /** connectionId of the participant whose viewport we follow. */
  following: number | null
  setTool: (t: Tool) => void
  setStyle: (s: Partial<Style>) => void
  select: (ids: string[]) => void
  setViewport: (v: Viewport) => void
  setEditingText: (id: string | null) => void
  setGrid: (g: GridMode) => void
  follow: (connectionId: number | null) => void
  reset: () => void
}

const initial = {
  tool: 'pencil' as Tool,
  style: { stroke: '#0f172a', fill: 'transparent', strokeWidth: 4, fontSize: 24, stickyColor: '#fef08a' },
  selection: [] as string[],
  viewport: { x: 0, y: 0, scale: 1 },
  editingTextId: null as string | null,
  following: null as number | null,
}

/** Local, per-user editor UI state (never shared with collaborators). */
export const useEditor = create<EditorState>((set) => ({
  ...initial,
  grid: getGridMode(),
  setTool: (tool) =>
    set((st) => ({ tool, selection: tool === 'select' ? st.selection : [], editingTextId: null })),
  setStyle: (s) => set((st) => ({ style: { ...st.style, ...s } })),
  select: (selection) => set({ selection }),
  setViewport: (viewport) => set({ viewport }),
  setEditingText: (editingTextId) => set({ editingTextId }),
  setGrid: (grid) => {
    setGridMode(grid)
    set({ grid })
  },
  follow: (following) => set({ following }),
  reset: () => set({ ...initial, grid: getGridMode() }),
}))

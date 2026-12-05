import { useEffect } from 'react'
import { isTyping } from '../lib/dom'
import type { BoardDoc } from './boardDoc'
import { copyShapes, readClipboardShapes } from './clipboard'
import { EDIT_TOOLS, useEditor, type Tool } from './editorStore'
import type { Shape } from './model'

const TOOL_KEYS: Record<string, Tool> = {
  v: 'select',
  h: 'hand',
  p: 'pencil',
  e: 'eraser',
  r: 'rect',
  o: 'ellipse',
  l: 'line',
  a: 'arrow',
  t: 'text',
  s: 'sticky',
}

interface Options {
  bd: BoardDoc
  readOnly: boolean
  getShapes: () => Shape[]
  onFit: () => void
  onZoom: (factor: number) => void
}

/** Global keyboard shortcuts for the editor. */
export function useShortcuts({ bd, readOnly, getShapes, onFit, onZoom }: Options) {
  useEffect(() => {
    const selected = () => {
      const ids = new Set(useEditor.getState().selection)
      return getShapes().filter((s) => ids.has(s.id))
    }
    const paste = async () => {
      const shapes = await readClipboardShapes()
      if (!shapes.length) return
      const ids = bd.insertCopies(shapes)
      bd.checkpoint()
      useEditor.getState().setTool('select')
      useEditor.getState().select(ids)
    }

    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || useEditor.getState().editingTextId) return
      const st = useEditor.getState()
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()

      if (mod) {
        if (key === 'z' && !readOnly) {
          e.preventDefault()
          if (e.shiftKey) bd.redo()
          else bd.undo()
        } else if (key === 'y' && !readOnly) {
          e.preventDefault()
          bd.redo()
        } else if (key === 'a') {
          e.preventDefault()
          st.setTool('select')
          st.select(getShapes().map((s) => s.id))
        } else if (key === 'c') {
          const sel = selected()
          if (sel.length) {
            e.preventDefault()
            void copyShapes(sel)
          }
        } else if (key === 'x' && !readOnly) {
          const sel = selected()
          if (sel.length) {
            e.preventDefault()
            void copyShapes(sel)
            bd.remove(sel.map((s) => s.id))
            st.select([])
          }
        } else if (key === 'v' && !readOnly) {
          e.preventDefault()
          void paste()
        } else if (key === 'd' && !readOnly) {
          const sel = selected()
          if (sel.length) {
            e.preventDefault()
            st.select(bd.insertCopies(sel))
            bd.checkpoint()
          }
        } else if (key === '0' || key === '1') {
          e.preventDefault()
          onFit()
        } else if (key === '=' || key === '+') {
          e.preventDefault()
          onZoom(1.2)
        } else if (key === '-') {
          e.preventDefault()
          onZoom(1 / 1.2)
        }
        return
      }
      if (e.altKey) return

      if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly && st.selection.length) {
        e.preventDefault()
        bd.remove(st.selection)
        st.select([])
      } else if (e.key === 'Escape') {
        st.select([])
      } else if (e.key === ']' && !readOnly && st.selection.length) {
        if (e.shiftKey) bd.bringToFront(st.selection)
        else bd.shift(st.selection, 1)
      } else if (e.key === '[' && !readOnly && st.selection.length) {
        if (e.shiftKey) bd.sendToBack(st.selection)
        else bd.shift(st.selection, -1)
      } else if (e.key === '}' && !readOnly && st.selection.length) {
        bd.bringToFront(st.selection)
      } else if (e.key === '{' && !readOnly && st.selection.length) {
        bd.sendToBack(st.selection)
      } else if (e.key.startsWith('Arrow') && !readOnly && st.selection.length) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        bd.updateMany(selected().map((s) => [s.id, { x: s.x + dx, y: s.y + dy }]))
      } else if (!e.shiftKey && TOOL_KEYS[key]) {
        const tool = TOOL_KEYS[key]
        if (readOnly && EDIT_TOOLS.has(tool)) return
        st.setTool(tool)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [bd, readOnly, getShapes, onFit, onZoom])
}

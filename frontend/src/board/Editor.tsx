import type Konva from 'konva'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { BoardDoc } from './boardDoc'
import { Canvas, type StrokePreview } from './Canvas'
import { useEditor } from './editorStore'
import { exportBoard, type ExportFormat } from './exportBoard'
import { clampScale, fitViewport, unionBounds, zoomAt } from './model'
import { StylePanel } from './StylePanel'
import { TextEditor } from './TextEditor'
import { Toolbar } from './Toolbar'
import { useBoardObjects, useUndoState } from './useBoardObjects'
import { useShortcuts } from './useShortcuts'
import { ZoomControls } from './ZoomControls'

interface Props {
  bd: BoardDoc
  readOnly: boolean
  title: string
  /** Rendered at the top left (board title, back link). */
  header?: ReactNode
  /** Rendered at the top right (participants, share button). */
  actions?: ReactNode
  /** Extra layers drawn over the canvas (live cursors). */
  overlay?: ReactNode
  remoteStrokes?: StrokePreview[]
  onPointer?: (p: { x: number; y: number } | null) => void
  onDraftStroke?: (s: { points: number[]; color: string; width: number } | null) => void
}

/**
 * The whiteboard editor: canvas, tools, style panel, zoom, undo/redo,
 * export and keyboard shortcuts. It knows nothing about networking; the
 * board page supplies a BoardDoc bound to the shared Yjs document.
 */
export function Editor({
  bd,
  readOnly,
  title,
  header,
  actions,
  overlay,
  remoteStrokes,
  onPointer,
  onDraftStroke,
}: Props) {
  const shapes = useBoardObjects(bd)
  const { canUndo, canRedo } = useUndoState(bd)
  const stageRef = useRef<Konva.Stage | null>(null)
  const size = useRef({ width: 800, height: 600 })
  const shapesRef = useRef(shapes)
  useLayoutEffect(() => {
    shapesRef.current = shapes
  }, [shapes])
  const editingTextId = useEditor((s) => s.editingTextId)
  const editing = editingTextId ? shapes.find((s) => s.id === editingTextId) : undefined
  const [exportOpen, setExportOpen] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  useEffect(() => {
    bd.setReadOnly(readOnly)
    if (readOnly) {
      const st = useEditor.getState()
      st.setTool('select')
      st.setEditingText(null)
    }
  }, [bd, readOnly])

  // Leave text editing if the object disappears (deleted by someone else).
  useEffect(() => {
    if (editingTextId && !editing) useEditor.getState().setEditingText(null)
  }, [editingTextId, editing])

  const getShapes = useCallback(() => shapesRef.current, [])
  const onFit = useCallback(() => {
    useEditor
      .getState()
      .setViewport(fitViewport(unionBounds(shapesRef.current), size.current.width, size.current.height))
  }, [])
  const onZoom = useCallback((factor: number) => {
    const { viewport, setViewport } = useEditor.getState()
    setViewport(
      zoomAt(viewport, size.current.width / 2, size.current.height / 2, clampScale(viewport.scale * factor)),
    )
  }, [])
  const onReset = useCallback(() => {
    const { viewport, setViewport } = useEditor.getState()
    setViewport(zoomAt(viewport, size.current.width / 2, size.current.height / 2, 1))
  }, [])
  const onSizeChange = useCallback((s: { width: number; height: number }) => {
    size.current = s
  }, [])

  useShortcuts({ bd, readOnly, getShapes, onFit, onZoom })

  const doExport = async (format: ExportFormat) => {
    setExportOpen(false)
    setExportError(null)
    try {
      await exportBoard(shapesRef.current, format, title)
    } catch {
      setExportError('Export failed. Please try again.')
    }
  }

  const iconBtn =
    'flex h-9 w-9 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent'

  return (
    <div className="relative h-full w-full overflow-hidden">
      <Canvas
        bd={bd}
        shapes={shapes}
        readOnly={readOnly}
        stageRef={stageRef}
        remoteStrokes={remoteStrokes}
        onPointer={onPointer}
        onDraftStroke={onDraftStroke}
        onSizeChange={onSizeChange}
      />
      {overlay}
      {editing && !readOnly && <TextEditor key={editing.id} bd={bd} shape={editing} />}

      <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex items-start justify-between gap-3">
        <div className="pointer-events-auto flex min-w-0 items-center gap-2">{header}</div>
        <div className="pointer-events-auto flex items-center gap-2">{actions}</div>
      </div>

      <div className="absolute bottom-16 left-3 z-30 max-sm:right-3 sm:top-20 sm:bottom-auto">
        <Toolbar readOnly={readOnly} />
      </div>

      <div className="absolute top-20 right-3 z-30 max-sm:hidden">
        <StylePanel bd={bd} shapes={shapes} readOnly={readOnly} />
      </div>

      <div className="absolute bottom-3 left-3 z-30 flex items-center gap-2">
        <ZoomControls onZoom={onZoom} onFit={onFit} onReset={onReset} />
        {!readOnly && (
          <div className="card flex gap-0.5 p-1">
            <button
              type="button"
              className={iconBtn}
              aria-label="Undo"
              title="Undo (Ctrl Z)"
              disabled={!canUndo}
              onClick={() => bd.undo()}
            >
              ↶
            </button>
            <button
              type="button"
              className={iconBtn}
              aria-label="Redo"
              title="Redo (Ctrl Shift Z)"
              disabled={!canRedo}
              onClick={() => bd.redo()}
            >
              ↷
            </button>
          </div>
        )}
      </div>

      {/* Kept above the bottom-right corner, where Liveblocks shows its badge on free plans. */}
      <div className="absolute right-3 bottom-16 z-30 flex flex-col items-end gap-2">
        {exportError && (
          <div role="alert" className="card px-3 py-2 text-sm text-red-700">
            {exportError}
          </div>
        )}
        {exportOpen && (
          <div className="card flex flex-col p-1" role="menu" aria-label="Export formats">
            {(['png', 'svg', 'pdf'] as const).map((f) => (
              <button
                key={f}
                type="button"
                role="menuitem"
                className="rounded-md px-4 py-2 text-left text-sm hover:bg-slate-100"
                onClick={() => void doExport(f)}
              >
                {f.toUpperCase()}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          className="btn-secondary"
          aria-expanded={exportOpen}
          disabled={shapes.length === 0}
          title={shapes.length === 0 ? 'Nothing to export yet' : 'Export the board'}
          onClick={() => setExportOpen((o) => !o)}
        >
          Export
        </button>
      </div>

      {readOnly && (
        <div className="pointer-events-none absolute bottom-3 left-1/2 z-30 -translate-x-1/2 rounded-full bg-slate-900/80 px-3 py-1 text-xs text-white">
          View only
        </div>
      )}
    </div>
  )
}

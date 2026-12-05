import type Konva from 'konva'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Arrow, Ellipse, Layer, Line, Rect, Stage, Transformer } from 'react-konva'
import type { BoardDoc } from './boardDoc'
import { EDIT_TOOLS, useEditor } from './editorStore'
import { intersects, normalizeRect, shapeBounds, zoomAt, type Shape } from './model'
import { ShapeNode } from './shapes/ShapeNode'
import { isTyping } from '../lib/dom'

export interface StrokePreview {
  key: string | number
  points: number[]
  color: string
  width: number
}

interface Props {
  bd: BoardDoc
  shapes: Shape[]
  readOnly: boolean
  stageRef: RefObject<Konva.Stage | null>
  /** In-progress strokes of other participants (from presence). */
  remoteStrokes?: StrokePreview[]
  /** Reports the local pointer in board coordinates (for live cursors). */
  onPointer?: (p: { x: number; y: number } | null) => void
  /** Reports this user's in-progress stroke (for live drawing previews). */
  onDraftStroke?: (s: { points: number[]; color: string; width: number } | null) => void
  onSizeChange?: (size: { width: number; height: number }) => void
}

type Draft =
  | { kind: 'path'; points: number[] }
  | {
      kind: 'shape'
      type: 'rect' | 'ellipse' | 'line' | 'arrow'
      x1: number
      y1: number
      x2: number
      y2: number
    }
  | { kind: 'marquee'; x1: number; y1: number; x2: number; y2: number }
  | null

const MOVE_SYNC_MS = 40

export function Canvas({
  bd,
  shapes,
  readOnly,
  stageRef,
  remoteStrokes = [],
  onPointer,
  onDraftStroke,
  onSizeChange,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const trRef = useRef<Konva.Transformer>(null)
  const [size, setSize] = useState({ width: 800, height: 600 })
  const [draft, setDraft] = useState<Draft>(null)
  const draftRef = useRef<Draft>(null)
  const erasing = useRef<Set<string> | null>(null)
  const [spaceDown, setSpaceDown] = useState(false)
  const dragOrigin = useRef<Map<string, { x: number; y: number }>>(new Map())
  const lastMoveSync = useRef(0)

  const { tool, style, selection, viewport, editingTextId, grid } = useEditor()
  const { select, setViewport, setEditingText, setTool } = useEditor.getState()
  const canEdit = !readOnly

  const updateDraft = (d: Draft) => {
    draftRef.current = d
    setDraft(d)
  }

  // Fill the container and follow its size.
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const next = { width: el.clientWidth, height: el.clientHeight }
      setSize(next)
      onSizeChange?.(next)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [onSizeChange])

  // Space bar = temporary hand tool.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping(e.target)) {
        setSpaceDown(true)
        e.preventDefault()
      }
    }
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpaceDown(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  // Attach the transformer to the selected nodes.
  useEffect(() => {
    const tr = trRef.current
    const stage = stageRef.current
    if (!tr || !stage) return
    const nodes =
      canEdit && tool === 'select'
        ? selection
            .filter((id) => id !== editingTextId)
            .map((id) => stage.findOne('#' + id))
            .filter((n): n is Konva.Node => !!n)
        : []
    tr.nodes(nodes)
    tr.getLayer()?.batchDraw()
  }, [selection, shapes, canEdit, tool, editingTextId, stageRef])

  const panning = tool === 'hand' || spaceDown

  const boardPointer = () => stageRef.current?.getRelativePointerPosition() ?? null

  const shapeIdAt = (target: Konva.Node): string | null => {
    const g = target.findAncestor('.shape', true)
    return g ? g.id() : null
  }

  const eraseAtPointer = () => {
    const stage = stageRef.current
    const pos = stage?.getPointerPosition()
    if (!stage || !pos || !erasing.current) return
    const hit = stage.getIntersection(pos)
    const id = hit ? shapeIdAt(hit) : null
    if (id && !erasing.current.has(id)) {
      erasing.current.add(id)
      bd.remove([id])
    }
  }

  const onPointerDown = (e: Konva.KonvaEventObject<PointerEvent>) => {
    if (panning || e.evt.button === 1 || e.evt.button === 2) return
    const p = boardPointer()
    if (!p) return
    const onEmpty = e.target === e.target.getStage()

    if (tool === 'select') {
      const id = onEmpty ? null : shapeIdAt(e.target)
      if (id) {
        if (e.evt.shiftKey)
          select(selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id])
        else if (!selection.includes(id)) select([id])
      } else if (onEmpty) {
        if (!e.evt.shiftKey) select([])
        updateDraft({ kind: 'marquee', x1: p.x, y1: p.y, x2: p.x, y2: p.y })
      }
      return
    }
    if (!canEdit || !EDIT_TOOLS.has(tool)) return
    bd.checkpoint()
    switch (tool) {
      case 'pencil':
        updateDraft({ kind: 'path', points: [p.x, p.y] })
        break
      case 'eraser':
        erasing.current = new Set()
        eraseAtPointer()
        break
      case 'rect':
      case 'ellipse':
      case 'line':
      case 'arrow':
        updateDraft({ kind: 'shape', type: tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y })
        break
      case 'text': {
        // Stop the follow-up mousedown from moving focus away from the
        // text overlay that opens below.
        e.evt.preventDefault()
        const id = bd.add({
          type: 'text',
          x: p.x,
          y: p.y - style.fontSize * 0.6,
          rotation: 0,
          stroke: style.stroke === '#ffffff' ? '#0f172a' : style.stroke,
          strokeWidth: 0,
          fill: 'transparent',
          opacity: 1,
          text: '',
          fontSize: style.fontSize,
          width: 320,
        })
        setTool('select')
        select([id])
        setEditingText(id)
        break
      }
      case 'sticky': {
        // Stop the follow-up mousedown from moving focus away from the
        // text overlay that opens below.
        e.evt.preventDefault()
        const id = bd.add({
          type: 'sticky',
          x: p.x - 100,
          y: p.y - 100,
          rotation: 0,
          stroke: '#0f172a',
          strokeWidth: 0,
          fill: style.stickyColor,
          opacity: 1,
          text: '',
          fontSize: 20,
          width: 200,
          height: 200,
        })
        setTool('select')
        select([id])
        setEditingText(id)
        break
      }
    }
  }

  const onPointerMove = () => {
    const p = boardPointer()
    onPointer?.(p)
    if (!p) return
    if (erasing.current) {
      eraseAtPointer()
      return
    }
    const d = draftRef.current
    if (!d) return
    if (d.kind === 'path') {
      const n = d.points.length
      const dx = p.x - d.points[n - 2]
      const dy = p.y - d.points[n - 1]
      // Skip sub-pixel jitter (in screen pixels) to keep strokes compact.
      if (dx * dx + dy * dy < (1.5 / viewport.scale) ** 2) return
      const next = { kind: 'path' as const, points: [...d.points, p.x, p.y] }
      updateDraft(next)
      onDraftStroke?.({ points: next.points, color: style.stroke, width: style.strokeWidth })
    } else {
      updateDraft({ ...d, x2: p.x, y2: p.y })
    }
  }

  const finishDraft = () => {
    if (erasing.current) {
      erasing.current = null
      bd.checkpoint()
      return
    }
    const d = draftRef.current
    updateDraft(null)
    if (!d) return
    if (d.kind === 'marquee') {
      const area = normalizeRect(d.x1, d.y1, d.x2, d.y2)
      if (area.width > 2 || area.height > 2) {
        const hits = shapes.filter((s) => intersects(area, shapeBounds(s))).map((s) => s.id)
        select(Array.from(new Set([...selection, ...hits])))
      }
      return
    }
    const common = { rotation: 0, stroke: style.stroke, strokeWidth: style.strokeWidth, opacity: 1 }
    if (d.kind === 'path') {
      onDraftStroke?.(null)
      const [x0, y0] = d.points
      const pts = d.points.length >= 4 ? d.points : [...d.points, d.points[0] + 0.1, d.points[1] + 0.1]
      bd.add({
        ...common,
        type: 'path',
        x: x0,
        y: y0,
        fill: 'transparent',
        points: pts.map((v, i) => v - (i % 2 ? y0 : x0)),
      })
    } else if (d.type === 'rect' || d.type === 'ellipse') {
      let r = normalizeRect(d.x1, d.y1, d.x2, d.y2)
      if (r.width < 4 && r.height < 4) r = { x: d.x1 - 60, y: d.y1 - 40, width: 120, height: 80 }
      bd.add({ ...common, type: d.type, ...r, fill: style.fill })
    } else {
      let dx = d.x2 - d.x1
      let dy = d.y2 - d.y1
      if (Math.hypot(dx, dy) < 4) {
        dx = 120
        dy = 0
      }
      bd.add({ ...common, type: d.type, x: d.x1, y: d.y1, fill: 'transparent', points: [0, 0, dx, dy] })
    }
    bd.checkpoint()
  }

  // Finish drafts even when the pointer is released outside the canvas.
  const finishRef = useRef(finishDraft)
  useEffect(() => {
    finishRef.current = finishDraft
  })
  useEffect(() => {
    const up = () => {
      if (draftRef.current || erasing.current) finishRef.current()
    }
    window.addEventListener('pointerup', up)
    return () => window.removeEventListener('pointerup', up)
  }, [])

  const onWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault()
    const stage = stageRef.current
    const pointer = stage?.getPointerPosition()
    if (!stage || !pointer) return
    if (e.evt.ctrlKey || e.evt.metaKey) {
      // Pinch-zoom on trackpads arrives as ctrl+wheel.
      const factor = Math.exp(-e.evt.deltaY * 0.01)
      setViewport(zoomAt(viewport, pointer.x, pointer.y, viewport.scale * factor))
    } else {
      setViewport({ ...viewport, x: viewport.x - e.evt.deltaX, y: viewport.y - e.evt.deltaY })
    }
  }

  // Moving shapes: the dragged node moves with Konva; the rest of the
  // selection follows, and positions are written to Yjs at most every 40 ms
  // so collaborators see the movement live.
  const onShapeDragStart = useCallback(
    (e: Konva.KonvaEventObject<DragEvent>) => {
      const id = e.target.id()
      const sel = useEditor.getState().selection
      const ids = sel.includes(id) ? sel : [id]
      if (!sel.includes(id)) select([id])
      dragOrigin.current = new Map(
        ids.map((sid) => {
          const node = stageRef.current?.findOne('#' + sid)
          return [sid, { x: node?.x() ?? 0, y: node?.y() ?? 0 }]
        }),
      )
      bd.checkpoint()
    },
    [bd, select, stageRef],
  )

  const syncDrag = useCallback(
    (target: Konva.Node, force: boolean) => {
      const origin = dragOrigin.current.get(target.id())
      if (!origin) return
      const dx = target.x() - origin.x
      const dy = target.y() - origin.y
      const patches: [string, Record<string, unknown>][] = []
      for (const [id, o] of dragOrigin.current) {
        if (id !== target.id()) stageRef.current?.findOne('#' + id)?.position({ x: o.x + dx, y: o.y + dy })
        patches.push([id, { x: o.x + dx, y: o.y + dy }])
      }
      const now = performance.now()
      if (force || now - lastMoveSync.current > MOVE_SYNC_MS) {
        lastMoveSync.current = now
        bd.updateMany(patches)
      }
    },
    [bd, stageRef],
  )

  const onShapeDragMove = useCallback(
    (e: Konva.KonvaEventObject<DragEvent>) => syncDrag(e.target, false),
    [syncDrag],
  )
  const onShapeDragEnd = useCallback(
    (e: Konva.KonvaEventObject<DragEvent>) => {
      syncDrag(e.target, true)
      dragOrigin.current = new Map()
      bd.checkpoint()
    },
    [bd, syncDrag],
  )

  const onTransformEnd = useCallback(
    (e: Konva.KonvaEventObject<Event>) => {
      const node = e.target
      const s = bd.get(node.id())
      if (!s) return
      const sx = node.scaleX()
      const sy = node.scaleY()
      node.scale({ x: 1, y: 1 })
      const patch: Record<string, unknown> = { x: node.x(), y: node.y(), rotation: node.rotation() }
      switch (s.type) {
        case 'rect':
        case 'ellipse':
        case 'sticky':
          patch.width = Math.max(8, s.width * sx)
          patch.height = Math.max(8, s.height * sy)
          break
        case 'text':
          patch.width = Math.max(20, s.width * sx)
          patch.fontSize = Math.min(400, Math.max(6, s.fontSize * sy))
          break
        default:
          patch.points = s.points.map((v, i) => v * (i % 2 ? sy : sx))
      }
      bd.update(s.id, patch)
      bd.checkpoint()
    },
    [bd],
  )

  const onDblClick = useCallback(
    (id: string) => {
      const s = bd.get(id)
      if (!canEdit || !s || (s.type !== 'text' && s.type !== 'sticky')) return
      select([id])
      setEditingText(id)
    },
    [bd, canEdit, select, setEditingText],
  )

  const cursor = panning
    ? 'grab'
    : tool === 'select'
      ? 'default'
      : tool === 'text'
        ? 'text'
        : canEdit
          ? 'crosshair'
          : 'not-allowed'

  const gridSize = 24 * viewport.scale
  const background =
    grid === 'dots'
      ? { backgroundImage: 'radial-gradient(#cbd5e1 1.2px, transparent 1.2px)' }
      : grid === 'lines'
        ? {
            backgroundImage:
              'linear-gradient(#e2e8f0 1px, transparent 1px), linear-gradient(90deg, #e2e8f0 1px, transparent 1px)',
          }
        : {}

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 touch-none select-none bg-white"
      style={{
        cursor,
        ...background,
        backgroundSize: `${gridSize}px ${gridSize}px`,
        backgroundPosition: `${viewport.x}px ${viewport.y}px`,
      }}
      onPointerLeave={() => onPointer?.(null)}
      data-testid="board-canvas"
    >
      <Stage
        ref={stageRef}
        width={size.width}
        height={size.height}
        x={viewport.x}
        y={viewport.y}
        scaleX={viewport.scale}
        scaleY={viewport.scale}
        draggable={panning}
        onDragEnd={(e) => {
          if (e.target === e.target.getStage()) setViewport({ ...viewport, x: e.target.x(), y: e.target.y() })
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDraft}
        onPointerCancel={finishDraft}
        onWheel={onWheel}
        onContextMenu={(e) => e.evt.preventDefault()}
      >
        <Layer>
          {shapes.map((s) => (
            <ShapeNode
              key={s.id}
              shape={s}
              draggable={canEdit && tool === 'select' && !panning && editingTextId !== s.id}
              editingText={editingTextId === s.id}
              onDragStart={onShapeDragStart}
              onDragMove={onShapeDragMove}
              onDragEnd={onShapeDragEnd}
              onTransformEnd={onTransformEnd}
              onDblClick={onDblClick}
            />
          ))}
          {remoteStrokes.map((r) => (
            <Line
              key={r.key}
              points={r.points}
              stroke={r.color}
              strokeWidth={r.width}
              tension={0.35}
              lineCap="round"
              lineJoin="round"
              opacity={0.7}
              listening={false}
            />
          ))}
          {draft && <DraftNode draft={draft} style={style} scale={viewport.scale} />}
          <Transformer
            ref={trRef}
            rotateEnabled
            keepRatio={false}
            ignoreStroke
            borderStroke="#4f46e5"
            anchorStroke="#4f46e5"
            anchorSize={9}
            anchorCornerRadius={2}
            boundBoxFunc={(oldBox, newBox) =>
              Math.abs(newBox.width) < 8 || Math.abs(newBox.height) < 8 ? oldBox : newBox
            }
          />
        </Layer>
      </Stage>
    </div>
  )
}

function DraftNode({
  draft,
  style,
  scale,
}: {
  draft: NonNullable<Draft>
  style: { stroke: string; fill: string; strokeWidth: number }
  scale: number
}) {
  if (draft.kind === 'path')
    return (
      <Line
        points={draft.points}
        stroke={style.stroke}
        strokeWidth={style.strokeWidth}
        tension={0.35}
        lineCap="round"
        lineJoin="round"
        listening={false}
      />
    )
  if (draft.kind === 'marquee') {
    const r = normalizeRect(draft.x1, draft.y1, draft.x2, draft.y2)
    return (
      <Rect
        {...r}
        fill="rgba(79,70,229,0.08)"
        stroke="#4f46e5"
        strokeWidth={1 / scale}
        dash={[4 / scale, 4 / scale]}
        listening={false}
      />
    )
  }
  const fill = style.fill === 'transparent' ? undefined : style.fill
  const r = normalizeRect(draft.x1, draft.y1, draft.x2, draft.y2)
  switch (draft.type) {
    case 'rect':
      return (
        <Rect
          {...r}
          cornerRadius={4}
          stroke={style.stroke}
          strokeWidth={style.strokeWidth}
          fill={fill}
          listening={false}
        />
      )
    case 'ellipse':
      return (
        <Ellipse
          x={r.x + r.width / 2}
          y={r.y + r.height / 2}
          radiusX={r.width / 2}
          radiusY={r.height / 2}
          stroke={style.stroke}
          strokeWidth={style.strokeWidth}
          fill={fill}
          listening={false}
        />
      )
    case 'line':
      return (
        <Line
          points={[draft.x1, draft.y1, draft.x2, draft.y2]}
          stroke={style.stroke}
          strokeWidth={style.strokeWidth}
          lineCap="round"
          listening={false}
        />
      )
    case 'arrow':
      return (
        <Arrow
          points={[draft.x1, draft.y1, draft.x2, draft.y2]}
          stroke={style.stroke}
          fill={style.stroke}
          strokeWidth={style.strokeWidth}
          pointerLength={Math.max(10, style.strokeWidth * 4)}
          pointerWidth={Math.max(10, style.strokeWidth * 4)}
          listening={false}
        />
      )
  }
}

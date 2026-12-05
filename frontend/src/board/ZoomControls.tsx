import { useEditor } from './editorStore'
import type { GridMode } from '../lib/storage'

const GRID_LABELS: Record<GridMode, string> = { none: 'No grid', dots: 'Dots', lines: 'Lines' }

export function ZoomControls({
  onZoom,
  onFit,
  onReset,
}: {
  onZoom: (f: number) => void
  onFit: () => void
  onReset: () => void
}) {
  const scale = useEditor((s) => s.viewport.scale)
  const grid = useEditor((s) => s.grid)
  const setGrid = useEditor((s) => s.setGrid)
  const btn =
    'flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-sm text-slate-700 hover:bg-slate-100'
  return (
    <div className="card flex items-center gap-0.5 p-1" aria-label="Zoom">
      <button
        type="button"
        className={btn}
        aria-label="Zoom out"
        title="Zoom out (Ctrl −)"
        onClick={() => onZoom(1 / 1.2)}
      >
        −
      </button>
      <button
        type="button"
        className={`${btn} w-14 tabular-nums`}
        title="Reset zoom to 100%"
        onClick={onReset}
      >
        {Math.round(scale * 100)}%
      </button>
      <button
        type="button"
        className={btn}
        aria-label="Zoom in"
        title="Zoom in (Ctrl +)"
        onClick={() => onZoom(1.2)}
      >
        +
      </button>
      <button type="button" className={btn} title="Fit to screen (Ctrl 1)" onClick={onFit}>
        Fit
      </button>
      <label className="sr-only" htmlFor="grid-mode">
        Grid
      </label>
      <select
        id="grid-mode"
        value={grid}
        onChange={(e) => setGrid(e.target.value as GridMode)}
        className="h-8 rounded-md border-0 bg-transparent px-1 text-sm text-slate-700 hover:bg-slate-100"
      >
        {(Object.keys(GRID_LABELS) as GridMode[]).map((g) => (
          <option key={g} value={g}>
            {GRID_LABELS[g]}
          </option>
        ))}
      </select>
    </div>
  )
}

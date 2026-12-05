import type { BoardDoc } from './boardDoc'
import { useEditor } from './editorStore'
import { FILLS, PALETTE, STICKY_COLORS, type Shape } from './model'

const WIDTHS = [2, 4, 8, 14]
const FONT_SIZES = [16, 24, 36, 56]

function Swatch({
  color,
  active,
  onClick,
  label,
}: {
  color: string
  active: boolean
  onClick: () => void
  label: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
      className={`h-6 w-6 rounded-full border ${active ? 'ring-2 ring-brand-500 ring-offset-1' : 'border-slate-300'}`}
      style={
        color === 'transparent'
          ? { background: 'linear-gradient(45deg, #fff 45%, #e11d48 45%, #e11d48 55%, #fff 55%)' }
          : { background: color }
      }
    />
  )
}

/**
 * Colors, stroke width and font size. Changes apply to the current style for
 * new objects and, when objects are selected, to those objects.
 */
export function StylePanel({ bd, shapes, readOnly }: { bd: BoardDoc; shapes: Shape[]; readOnly: boolean }) {
  const { style, setStyle, selection, tool } = useEditor()
  if (readOnly) return null
  const selected = shapes.filter((s) => selection.includes(s.id))
  const showFor =
    selected.length > 0 || ['pencil', 'rect', 'ellipse', 'line', 'arrow', 'text', 'sticky'].includes(tool)
  if (!showFor) return null

  const apply = (patch: Record<string, unknown>, filter: (s: Shape) => boolean = () => true) => {
    const targets = selected.filter(filter)
    if (targets.length) {
      bd.updateMany(targets.map((s) => [s.id, patch]))
      bd.checkpoint()
    }
  }

  const hasSticky = selected.some((s) => s.type === 'sticky') || (selected.length === 0 && tool === 'sticky')
  const hasFill =
    selected.some((s) => s.type === 'rect' || s.type === 'ellipse') || tool === 'rect' || tool === 'ellipse'
  const hasText = selected.some((s) => s.type === 'text') || tool === 'text'
  const hasStroke =
    selected.some((s) => ['path', 'rect', 'ellipse', 'line', 'arrow'].includes(s.type)) ||
    ['pencil', 'rect', 'ellipse', 'line', 'arrow'].includes(tool)

  return (
    <div className="card w-56 space-y-3 p-3 text-xs" aria-label="Style">
      <div>
        <div className="mb-1.5 font-medium text-slate-600">Color</div>
        <div className="flex flex-wrap gap-1.5">
          {PALETTE.map((c) => (
            <Swatch
              key={c}
              color={c}
              label={`Color ${c}`}
              active={style.stroke === c}
              onClick={() => {
                setStyle({ stroke: c })
                apply({ stroke: c }, (s) => s.type !== 'sticky' || c !== '#ffffff')
              }}
            />
          ))}
        </div>
      </div>
      {hasFill && (
        <div>
          <div className="mb-1.5 font-medium text-slate-600">Fill</div>
          <div className="flex flex-wrap gap-1.5">
            {FILLS.map((c) => (
              <Swatch
                key={c}
                color={c}
                label={c === 'transparent' ? 'No fill' : `Fill ${c}`}
                active={style.fill === c}
                onClick={() => {
                  setStyle({ fill: c })
                  apply({ fill: c }, (s) => s.type === 'rect' || s.type === 'ellipse')
                }}
              />
            ))}
          </div>
        </div>
      )}
      {hasSticky && (
        <div>
          <div className="mb-1.5 font-medium text-slate-600">Note color</div>
          <div className="flex flex-wrap gap-1.5">
            {STICKY_COLORS.map((c) => (
              <Swatch
                key={c}
                color={c}
                label={`Note ${c}`}
                active={style.stickyColor === c}
                onClick={() => {
                  setStyle({ stickyColor: c })
                  apply({ fill: c }, (s) => s.type === 'sticky')
                }}
              />
            ))}
          </div>
        </div>
      )}
      {hasStroke && (
        <div>
          <div className="mb-1.5 font-medium text-slate-600">Stroke width</div>
          <div className="flex gap-1.5">
            {WIDTHS.map((w) => (
              <button
                key={w}
                type="button"
                aria-label={`Stroke width ${w}`}
                aria-pressed={style.strokeWidth === w}
                onClick={() => {
                  setStyle({ strokeWidth: w })
                  apply({ strokeWidth: w }, (s) => s.type !== 'text' && s.type !== 'sticky')
                }}
                className={`flex h-8 flex-1 items-center justify-center rounded-md border ${
                  style.strokeWidth === w
                    ? 'border-brand-500 bg-brand-50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span
                  className="block rounded-full bg-slate-800"
                  style={{ width: 18, height: Math.min(w, 10) }}
                />
              </button>
            ))}
          </div>
        </div>
      )}
      {hasText && (
        <div>
          <div className="mb-1.5 font-medium text-slate-600">Font size</div>
          <div className="flex gap-1.5">
            {FONT_SIZES.map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={style.fontSize === f}
                onClick={() => {
                  setStyle({ fontSize: f })
                  apply({ fontSize: f }, (s) => s.type === 'text')
                }}
                className={`h-8 flex-1 rounded-md border ${
                  style.fontSize === f ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
      )}
      {selected.length > 0 && (
        <div>
          <div className="mb-1.5 font-medium text-slate-600">Arrange</div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              className="btn-secondary px-2 py-1 text-xs"
              onClick={() => bd.bringToFront(selection)}
            >
              To front
            </button>
            <button
              type="button"
              className="btn-secondary px-2 py-1 text-xs"
              onClick={() => bd.sendToBack(selection)}
            >
              To back
            </button>
            <button
              type="button"
              className="btn-secondary px-2 py-1 text-xs"
              onClick={() => bd.shift(selection, 1)}
            >
              Forward
            </button>
            <button
              type="button"
              className="btn-secondary px-2 py-1 text-xs"
              onClick={() => bd.shift(selection, -1)}
            >
              Backward
            </button>
            <button
              type="button"
              className="btn-danger col-span-2 px-2 py-1 text-xs"
              onClick={() => {
                bd.remove(selection)
                useEditor.getState().select([])
              }}
            >
              Delete
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

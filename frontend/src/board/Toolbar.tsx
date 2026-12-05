import { EDIT_TOOLS, useEditor, type Tool } from './editorStore'

interface ToolDef {
  tool: Tool
  label: string
  key: string
  icon: React.ReactNode
}

const I = (d: string) => (
  <svg
    viewBox="0 0 24 24"
    className="h-5 w-5"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
)

const TOOLS: ToolDef[] = [
  { tool: 'select', label: 'Select', key: 'V', icon: I('M5 3l14 8-6 2-2 6z') },
  {
    tool: 'hand',
    label: 'Pan',
    key: 'H',
    icon: I(
      'M8 13V5a2 2 0 014 0v6m0-4a2 2 0 014 0v4m0-2a2 2 0 014 0v5a7 7 0 01-7 7h-1a7 7 0 01-6-3l-3-5a2 2 0 013-2l2 2',
    ),
  },
  { tool: 'pencil', label: 'Pencil', key: 'P', icon: I('M4 20l4-1 11-11-3-3L5 16zM14 6l3 3') },
  { tool: 'eraser', label: 'Eraser', key: 'E', icon: I('M7 21h10M5 15l8-8 6 6-6 6H9z') },
  { tool: 'rect', label: 'Rectangle', key: 'R', icon: I('M4 6h16v12H4z') },
  { tool: 'ellipse', label: 'Circle', key: 'O', icon: I('M12 4a8 8 0 100 16 8 8 0 000-16z') },
  { tool: 'line', label: 'Line', key: 'L', icon: I('M5 19L19 5') },
  { tool: 'arrow', label: 'Arrow', key: 'A', icon: I('M5 19L19 5m0 0h-8m8 0v8') },
  { tool: 'text', label: 'Text', key: 'T', icon: I('M5 6V4h14v2M12 4v16m-3 0h6') },
  { tool: 'sticky', label: 'Sticky note', key: 'S', icon: I('M5 4h14v10l-6 6H5zM13 20v-6h6') },
]

export function Toolbar({ readOnly }: { readOnly: boolean }) {
  const tool = useEditor((s) => s.tool)
  const setTool = useEditor((s) => s.setTool)
  return (
    <div
      role="toolbar"
      aria-label="Drawing tools"
      className="card flex gap-1 p-1.5 max-sm:overflow-x-auto sm:flex-col"
    >
      {TOOLS.map((t) => {
        const disabled = readOnly && EDIT_TOOLS.has(t.tool)
        const active = tool === t.tool
        return (
          <button
            key={t.tool}
            type="button"
            title={disabled ? `${t.label} (view only)` : `${t.label} (${t.key})`}
            aria-label={t.label}
            aria-pressed={active}
            disabled={disabled}
            onClick={() => setTool(t.tool)}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition ${
              active ? 'bg-brand-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            } disabled:cursor-not-allowed disabled:opacity-30`}
          >
            {t.icon}
          </button>
        )
      })}
    </div>
  )
}

import { useOthers } from '@liveblocks/react'
import { shallow } from '@liveblocks/client'
import { useEditor } from '../board/editorStore'

/** Live cursors of the other participants, drawn over the canvas. */
export function Cursors() {
  const viewport = useEditor((s) => s.viewport)
  const others = useOthers(
    (list) =>
      list
        .filter((o) => o.presence.cursor)
        .map((o) => ({
          id: o.connectionId,
          cursor: o.presence.cursor!,
          name: o.info.name,
          color: o.info.color,
        })),
    shallow,
  )
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden="true">
      {others.map((o) => (
        <div
          key={o.id}
          className="absolute top-0 left-0 transition-transform duration-75 ease-linear"
          style={{
            transform: `translate(${o.cursor.x * viewport.scale + viewport.x}px, ${o.cursor.y * viewport.scale + viewport.y}px)`,
          }}
        >
          <svg width="18" height="22" viewBox="0 0 18 22" className="drop-shadow">
            <path
              d="M1 1l15 9-7 1.5L5.5 20z"
              fill={o.color}
              stroke="#fff"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </svg>
          <div
            className="mt-0.5 ml-3 max-w-40 truncate rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-white shadow"
            style={{ background: o.color }}
          >
            {o.name}
          </div>
        </div>
      ))}
    </div>
  )
}

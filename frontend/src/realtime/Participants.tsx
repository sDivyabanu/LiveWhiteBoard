import { useOthers, useSelf, useStatus } from '@liveblocks/react'
import { shallow } from '@liveblocks/client'
import { useEditor } from '../board/editorStore'

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '?'
  )
}

const STATUS: Record<string, { label: string; dot: string }> = {
  connected: { label: 'Connected', dot: 'bg-emerald-500' },
  connecting: { label: 'Connecting…', dot: 'bg-amber-400 animate-pulse' },
  reconnecting: { label: 'Reconnecting…', dot: 'bg-amber-400 animate-pulse' },
  disconnected: { label: 'Offline', dot: 'bg-red-500' },
  initial: { label: 'Connecting…', dot: 'bg-slate-300' },
}

export function ConnectionStatus() {
  const status = useStatus()
  const s = STATUS[status] ?? STATUS.initial
  return (
    <div
      className="card flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-600"
      role="status"
      aria-live="polite"
    >
      <span className={`h-2 w-2 rounded-full ${s.dot}`} />
      <span className="max-sm:sr-only">{s.label}</span>
    </div>
  )
}

const ROLE_LABEL = { owner: 'Owner', write: 'Can edit', read: 'View only' } as const

/** Avatars of everyone in the room, with follow-viewport controls. */
export function Participants() {
  const self = useSelf((me) => ({ name: me.info.name, color: me.info.color, role: me.info.role }), shallow)
  const others = useOthers(
    (list) =>
      list.map((o) => ({
        id: o.connectionId,
        name: o.info.name,
        color: o.info.color,
        role: o.info.role,
        canFollow: !!o.presence.viewport,
      })),
    shallow,
  )
  const following = useEditor((s) => s.following)
  const follow = useEditor((s) => s.follow)
  const shown = others.slice(0, 5)
  const extra = others.length - shown.length

  return (
    <details className="relative">
      <summary
        className="card flex cursor-pointer list-none items-center gap-1 px-1.5 py-1"
        aria-label={`${others.length + 1} participant${others.length ? 's' : ''}`}
      >
        <div className="flex -space-x-2">
          {self && (
            <span
              className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white text-[11px] font-semibold text-white"
              style={{ background: self.color }}
              title={`${self.name} (you)`}
            >
              {initials(self.name)}
            </span>
          )}
          {shown.map((o) => (
            <span
              key={o.id}
              className={`flex h-7 w-7 items-center justify-center rounded-full border-2 text-[11px] font-semibold text-white ${
                following === o.id ? 'border-brand-500' : 'border-white'
              }`}
              style={{ background: o.color }}
              title={o.name}
            >
              {initials(o.name)}
            </span>
          ))}
          {extra > 0 && (
            <span className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-slate-200 text-[11px] font-semibold text-slate-700">
              +{extra}
            </span>
          )}
        </div>
      </summary>
      <div className="card absolute right-0 z-40 mt-2 w-64 p-2 text-sm">
        <div className="px-2 pb-1 text-xs font-medium text-slate-500">
          On this board ({others.length + 1})
        </div>
        <ul className="max-h-72 overflow-y-auto">
          {self && (
            <li className="flex items-center gap-2 rounded-md px-2 py-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: self.color }} />
              <span className="flex-1 truncate">{self.name} (you)</span>
              <span className="text-xs text-slate-500">{ROLE_LABEL[self.role]}</span>
            </li>
          )}
          {others.map((o) => (
            <li key={o.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-slate-50">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: o.color }} />
              <span className="flex-1 truncate">{o.name}</span>
              {o.canFollow && (
                <button
                  type="button"
                  className="rounded px-1.5 py-0.5 text-xs text-brand-700 hover:bg-brand-50"
                  aria-pressed={following === o.id}
                  onClick={() => follow(following === o.id ? null : o.id)}
                >
                  {following === o.id ? 'Unfollow' : 'Follow'}
                </button>
              )}
              <span className="text-xs text-slate-500">{ROLE_LABEL[o.role]}</span>
            </li>
          ))}
        </ul>
      </div>
    </details>
  )
}

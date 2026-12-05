import { shallow } from '@liveblocks/client'
import {
  useLostConnectionListener,
  useOthers,
  useRoom,
  useSelf,
  useStatus,
  useUpdateMyPresence,
} from '@liveblocks/react'
import { getYjsProviderForRoom } from '@liveblocks/yjs'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { BoardDoc } from '../board/boardDoc'
import type { StrokePreview } from '../board/Canvas'
import { Editor } from '../board/Editor'
import { useEditor } from '../board/editorStore'
import { Spinner } from '../components/ui'
import type { ApiError } from '../lib/api'
import type { Role } from '../lib/types'
import { Cursors } from './Cursors'
import { roundRect, viewportFor, visibleRect } from './followViewport'
import { useHeartbeat } from './useHeartbeat'
import { recoverIfEmpty, usePersistence } from './usePersistence'

interface Props {
  boardId: string
  title: string
  header: ReactNode
  actions: ReactNode
  /** The participant lost access (link revoked, removed, board deleted). */
  onAccessLost: (err: ApiError) => void
  onRoleChange?: (role: Role) => void
  /** Side panels that need the shared document (version history). */
  renderPanel?: (ctx: { bd: BoardDoc; canWrite: boolean }) => ReactNode
}

/** Binds the editor to the room's shared Yjs document and presence. */
export function BoardSession({
  boardId,
  title,
  header,
  actions,
  onAccessLost,
  onRoleChange,
  renderPanel,
}: Props) {
  const room = useRoom()
  const status = useStatus()
  const [bd, setBd] = useState<BoardDoc | null>(null)
  const canWrite = useSelf((me) => me.canWrite) ?? false
  const role = useSelf((me) => me.info.role)
  const updateMyPresence = useUpdateMyPresence()
  const [connectionFailed, setConnectionFailed] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const size = useRef({ width: 0, height: 0 })

  // Create the BoardDoc once the Yjs document has synced with the room.
  useEffect(() => {
    const provider = getYjsProviderForRoom(room)
    const doc = provider.getYDoc()
    const board = new BoardDoc(doc)
    let done = false
    const onSync = (synced: boolean) => {
      if (synced && !done) {
        done = true
        setBd(board)
      }
    }
    if (provider.synced) onSync(true)
    else provider.on('sync', onSync)
    return () => {
      provider.off('sync', onSync)
      board.destroy()
      setBd(null)
    }
  }, [room])

  // Restore from the latest snapshot if the room came back empty.
  const recovered = useRef(false)
  useEffect(() => {
    if (!bd || !canWrite || recovered.current) return
    recovered.current = true
    recoverIfEmpty(boardId, bd.doc).catch(() => undefined)
  }, [bd, canWrite, boardId])

  usePersistence(boardId, bd?.doc ?? null, canWrite)

  useHeartbeat(boardId, status === 'connected', {
    onRole: (next) => {
      onRoleChange?.(next)
      // The token's permissions are fixed at issue time; reconnecting
      // fetches a token that reflects the new role.
      if (role && next !== role) room.reconnect()
    },
    onLost: (err) => {
      room.disconnect()
      onAccessLost(err)
    },
  })

  useLostConnectionListener((event) => {
    setConnectionFailed(event === 'failed')
  })

  // Share the visible area so others can follow this participant.
  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return
    const measure = () => {
      size.current = { width: el.clientWidth, height: el.clientHeight }
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    let last = ''
    const publish = (v = useEditor.getState().viewport) => {
      if (!size.current.width) return
      const rect = roundRect(visibleRect(v, size.current.width, size.current.height))
      const key = JSON.stringify(rect)
      if (key === last) return
      last = key
      updateMyPresence({ viewport: rect })
    }
    publish()
    return useEditor.subscribe((s, prev) => {
      if (s.viewport !== prev.viewport) publish(s.viewport)
    })
  }, [updateMyPresence])

  // Follow mode: mirror another participant's viewport.
  const following = useEditor((s) => s.following)
  const followed = useOthers((others) =>
    following === null ? null : (others.find((o) => o.connectionId === following) ?? null),
  )
  const followedViewport = followed?.presence.viewport ?? null
  const followedGone = following !== null && followed === null
  useEffect(() => {
    if (followedGone) useEditor.getState().follow(null)
  }, [followedGone])
  useEffect(() => {
    if (!followedViewport || !size.current.width) return
    useEditor.getState().setViewport(viewportFor(followedViewport, size.current.width, size.current.height))
  }, [followedViewport])

  const remoteStrokes: StrokePreview[] = useOthers(
    (others) =>
      others.filter((o) => o.presence.stroke).map((o) => ({ key: o.connectionId, ...o.presence.stroke! })),
    shallow,
  )

  const onPointer = useCallback(
    (p: { x: number; y: number } | null) => updateMyPresence({ cursor: p }),
    [updateMyPresence],
  )
  const onDraftStroke = useCallback(
    (s: { points: number[]; color: string; width: number } | null) => updateMyPresence({ stroke: s }),
    [updateMyPresence],
  )

  // Reset local editor state when leaving the board.
  useEffect(() => () => useEditor.getState().reset(), [])

  if (!bd) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner label="Connecting to the board" />
      </div>
    )
  }

  return (
    <div ref={boxRef} className="h-full w-full">
      <Editor
        bd={bd}
        readOnly={!canWrite}
        title={title}
        header={header}
        actions={actions}
        overlay={
          <>
            <Cursors />
            {renderPanel?.({ bd, canWrite })}
            {followed && (
              <div className="absolute top-16 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full bg-slate-900/85 px-3 py-1 text-xs text-white">
                Following {followed.info.name}
                <button type="button" className="underline" onClick={() => useEditor.getState().follow(null)}>
                  Stop
                </button>
              </div>
            )}
            {connectionFailed && (
              <div
                role="alert"
                className="absolute top-16 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-lg bg-amber-50 px-4 py-2 text-sm text-amber-900 shadow ring-1 ring-amber-200"
              >
                Connection lost. Changes made now may not reach others.
                <button
                  type="button"
                  className="btn-secondary px-2 py-1 text-xs"
                  onClick={() => room.reconnect()}
                >
                  Reconnect
                </button>
              </div>
            )}
          </>
        }
        remoteStrokes={remoteStrokes}
        onPointer={onPointer}
        onDraftStroke={onDraftStroke}
      />
    </div>
  )
}

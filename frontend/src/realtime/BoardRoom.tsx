import { LiveblocksProvider, RoomProvider } from '@liveblocks/react'
import { useState, type ComponentProps } from 'react'
import { makeAuthEndpoint, type DenialReason } from './authEndpoint'
import { BoardSession } from './BoardSession'
import { INITIAL_PRESENCE, roomId } from './types'

const DENIAL_TEXT: Record<DenialReason, { title: string; body: string; retry: boolean }> = {
  not_found: {
    title: 'No access to this board',
    body: 'The board may have been deleted or expired, or your access was removed.',
    retry: false,
  },
  expired: { title: 'This link has expired', body: 'Ask the board owner for a new link.', retry: false },
  revoked: { title: 'This link was revoked', body: 'Ask the board owner for a new link.', retry: false },
  link_busy: {
    title: 'The board is full right now',
    body: 'This link allows a limited number of people at the same time. Try again in a moment.',
    retry: true,
  },
  unavailable: {
    title: 'Real-time collaboration is unavailable',
    body: 'The server is not configured for live collaboration. Please try again later.',
    retry: true,
  },
  forbidden: {
    title: 'You cannot open this board',
    body: 'You do not have access to this board.',
    retry: false,
  },
}

type Props = ComponentProps<typeof BoardSession>

function Connection({ onDenied, ...props }: Props & { onDenied: (r: DenialReason) => void }) {
  const [authEndpoint] = useState(() => makeAuthEndpoint(onDenied))
  return (
    <LiveblocksProvider authEndpoint={authEndpoint} throttle={50} lostConnectionTimeout={8000}>
      <RoomProvider id={roomId(props.boardId)} initialPresence={INITIAL_PRESENCE}>
        <BoardSession {...props} />
      </RoomProvider>
    </LiveblocksProvider>
  )
}

/**
 * Connects to the board's Liveblocks room. Access tokens come from our
 * backend (see makeAuthEndpoint); if it refuses, the reason is shown
 * instead of the editor.
 */
export function BoardRoom(props: Props) {
  const [denied, setDenied] = useState<DenialReason | null>(null)
  const [attempt, setAttempt] = useState(0)

  if (denied) {
    const d = DENIAL_TEXT[denied]
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="card max-w-md p-6 text-center" role="alert">
          <h1 className="text-lg font-semibold">{d.title}</h1>
          <p className="mt-2 text-sm text-slate-600">{d.body}</p>
          <div className="mt-5 flex justify-center gap-2">
            {d.retry && (
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  setDenied(null)
                  setAttempt((a) => a + 1)
                }}
              >
                Try again
              </button>
            )}
            <a href="/" className="btn-secondary">
              Go home
            </a>
          </div>
        </div>
      </div>
    )
  }

  return (
    // A new client per attempt, so "Try again" re-authenticates.
    <Connection key={attempt} onDenied={setDenied} {...props} />
  )
}

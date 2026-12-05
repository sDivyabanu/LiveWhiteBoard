import { useState } from 'react'
import { api, errorMessage } from '../../lib/api'
import type { Board } from '../../lib/types'

/** Board title; the owner can rename it inline. */
export function BoardTitle({ board, onRenamed }: { board: Board; onRenamed: (b: Board) => void }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(board.title)
  const [error, setError] = useState<string | null>(null)

  if (board.role !== 'owner') {
    return <h1 className="max-w-[40vw] truncate text-sm font-semibold text-slate-800">{board.title}</h1>
  }

  const save = async () => {
    const title = value.trim()
    setEditing(false)
    if (!title || title === board.title) {
      setValue(board.title)
      return
    }
    try {
      onRenamed(await api.renameBoard(board.id, title))
      setError(null)
    } catch (err) {
      setValue(board.title)
      setError(errorMessage(err))
    }
  }

  return editing ? (
    <input
      className="input h-8 w-56 py-1"
      aria-label="Board title"
      autoFocus
      maxLength={120}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => void save()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          setValue(board.title)
          setEditing(false)
        }
      }}
    />
  ) : (
    <button
      type="button"
      className="max-w-[40vw] truncate rounded-md px-1.5 py-1 text-sm font-semibold text-slate-800 hover:bg-slate-100"
      title={error ?? 'Rename board'}
      onClick={() => setEditing(true)}
    >
      {board.title}
    </button>
  )
}

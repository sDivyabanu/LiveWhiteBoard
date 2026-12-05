import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, errorMessage } from './api'
import { rememberBoard, setRecoveryKey } from './storage'

/** Creates a board (guest or registered) and opens the editor immediately. */
export function useCreateBoard() {
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const create = useCallback(
    async (title?: string) => {
      setCreating(true)
      setError(null)
      try {
        const { board, recoveryKey } = await api.createBoard(title)
        if (recoveryKey) setRecoveryKey(board.id, recoveryKey)
        rememberBoard(board)
        navigate(`/b/${board.id}`)
      } catch (err) {
        setError(errorMessage(err))
      } finally {
        setCreating(false)
      }
    },
    [navigate],
  )

  return { create, creating, error }
}

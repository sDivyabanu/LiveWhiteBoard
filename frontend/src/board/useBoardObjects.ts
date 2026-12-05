import { useEffect, useState, useSyncExternalStore } from 'react'
import type { BoardDoc } from './boardDoc'
import type { Shape } from './model'

/**
 * Subscribes to the shared document and returns the current shapes. Any
 * change (local or remote) produces a new, sorted list; React re-renders
 * once per Yjs transaction, not once per property.
 */
export function useBoardObjects(bd: BoardDoc): Shape[] {
  const [store] = useState(() => {
    let cache: Shape[] = bd.list()
    return {
      subscribe(cb: () => void) {
        const handler = () => {
          cache = bd.list()
          cb()
        }
        bd.objects.observeDeep(handler)
        return () => bd.objects.unobserveDeep(handler)
      },
      get: () => cache,
    }
  })
  return useSyncExternalStore(store.subscribe, store.get)
}

/** Tracks whether undo/redo are available. */
export function useUndoState(bd: BoardDoc) {
  const [state, setState] = useState({ canUndo: false, canRedo: false })
  useEffect(() => {
    const update = () =>
      setState({ canUndo: bd.undoManager.undoStack.length > 0, canRedo: bd.undoManager.redoStack.length > 0 })
    update()
    bd.undoManager.on('stack-item-added', update)
    bd.undoManager.on('stack-item-popped', update)
    bd.undoManager.on('stack-cleared', update)
    return () => {
      bd.undoManager.off('stack-item-added', update)
      bd.undoManager.off('stack-item-popped', update)
      bd.undoManager.off('stack-cleared', update)
    }
  }, [bd])
  return state
}

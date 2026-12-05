import { useState } from 'react'
import { Alert, Modal } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { copyText } from '../../lib/format'
import { getRecoveryKey, setRecoveryKey } from '../../lib/storage'

/**
 * Shows a guest owner their owner key: the secret that proves ownership
 * from another browser (to recover control or save the board to an
 * account). It is never put in a URL and never shown to collaborators.
 */
export function OwnerKeyDialog({ boardId, onClose }: { boardId: string; onClose: () => void }) {
  const [key, setKey] = useState(() => getRecoveryKey(boardId))
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const rotate = async () => {
    setBusy(true)
    setError(null)
    try {
      const { recoveryKey } = await api.rotateRecoveryKey(boardId)
      setRecoveryKey(boardId, recoveryKey)
      setKey(recoveryKey)
      setCopied(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Owner key" onClose={onClose}>
      <div className="space-y-4 text-sm text-slate-700">
        <p>
          This browser owns the board. Keep this key private: it lets you take back ownership from another
          device, or save the board to an account later. Collaborators never see it.
        </p>
        {key ? (
          <div className="flex gap-2">
            <input
              className="input font-mono text-xs"
              readOnly
              value={key}
              aria-label="Owner key"
              onFocus={(e) => e.currentTarget.select()}
            />
            <button
              type="button"
              className="btn-secondary shrink-0"
              onClick={async () => setCopied(await copyText(key))}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        ) : (
          <Alert kind="info">No owner key is stored in this browser. Generate a new one below.</Alert>
        )}
        {error && <Alert>{error}</Alert>}
        <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <p className="text-xs text-slate-500">Generating a new key makes the old one stop working.</p>
          <button
            type="button"
            className="btn-secondary shrink-0"
            disabled={busy}
            onClick={() => void rotate()}
          >
            {key ? 'New key' : 'Generate key'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

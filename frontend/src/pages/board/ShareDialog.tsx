import { useCallback, useEffect, useState } from 'react'
import { Alert, Modal, Spinner } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { copyText, formatRelative } from '../../lib/format'
import { buildLinkInput, emptyLinkForm, linkFormFrom, type LinkForm } from '../../lib/linkForm'
import { getSavedLinks, saveLink } from '../../lib/storage'
import type { Board, Permission, ShareLink } from '../../lib/types'

const STATUS_STYLE: Record<ShareLink['status'], string> = {
  active: 'bg-emerald-50 text-emerald-700',
  expired: 'bg-slate-100 text-slate-600',
  revoked: 'bg-rose-50 text-rose-700',
  full: 'bg-amber-50 text-amber-800',
}

function CopyButton({ text, label = 'Copy link' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
      onClick={async () => {
        setCopied(await copyText(text))
        setTimeout(() => setCopied(false), 1500)
      }}
    >
      {copied ? 'Copied' : label}
    </button>
  )
}

function LinkOptions({
  form,
  onChange,
  advanced,
}: {
  form: LinkForm
  onChange: (f: LinkForm) => void
  advanced: boolean
}) {
  const set = (patch: Partial<LinkForm>) => onChange({ ...form, ...patch })
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="link-permission">
            Access
          </label>
          <select
            id="link-permission"
            className="input"
            value={form.permission}
            onChange={(e) => set({ permission: e.target.value as Permission })}
          >
            <option value="write">Can edit</option>
            <option value="read">View only</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="link-label">
            Label (optional)
          </label>
          <input
            id="link-label"
            className="input"
            maxLength={80}
            placeholder="e.g. Design team"
            value={form.label}
            onChange={(e) => set({ label: e.target.value })}
          />
        </div>
      </div>
      {advanced && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="link-expiry">
                Expires
              </label>
              <select
                id="link-expiry"
                className="input"
                value={form.expiry}
                onChange={(e) => set({ expiry: e.target.value as LinkForm['expiry'] })}
              >
                <option value="never">Never</option>
                <option value="1h">In 1 hour</option>
                <option value="24h">In 24 hours</option>
                <option value="7d">In 7 days</option>
                <option value="custom">Custom date…</option>
                {form.expiry === 'keep' && <option value="keep">Keep current</option>}
              </select>
            </div>
            {form.expiry === 'custom' && (
              <div>
                <label className="label" htmlFor="link-expires-at">
                  Date and time
                </label>
                <input
                  id="link-expires-at"
                  type="datetime-local"
                  className="input"
                  value={form.expiresAt}
                  onChange={(e) => set({ expiresAt: e.target.value })}
                />
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="link-max-unique">
                Max people (total)
              </label>
              <input
                id="link-max-unique"
                type="number"
                min={1}
                max={10000}
                className="input"
                placeholder="Unlimited"
                value={form.maxUnique}
                onChange={(e) => set({ maxUnique: e.target.value })}
              />
            </div>
            <div>
              <label className="label" htmlFor="link-max-concurrent">
                Max at the same time
              </label>
              <input
                id="link-max-concurrent"
                type="number"
                min={1}
                max={1000}
                className="input"
                placeholder="Unlimited"
                value={form.maxConcurrent}
                onChange={(e) => set({ maxConcurrent: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="link-password">
              {form.hasPassword ? 'New password (leave empty to keep)' : 'Password (optional)'}
            </label>
            <input
              id="link-password"
              type="password"
              autoComplete="new-password"
              className="input"
              minLength={4}
              maxLength={72}
              value={form.password}
              onChange={(e) => set({ password: e.target.value })}
            />
          </div>
        </>
      )}
    </div>
  )
}

function usage(link: ShareLink): string {
  const parts = [`${link.uniqueCount}${link.maxUnique ? ` / ${link.maxUnique}` : ''} joined`]
  if (link.maxConcurrent) parts.push(`${link.activeCount} / ${link.maxConcurrent} online`)
  else if (link.activeCount) parts.push(`${link.activeCount} online`)
  return parts.join(' · ')
}

function LinkRow({
  link,
  url,
  advanced,
  onChanged,
}: {
  link: ShareLink
  url: string | undefined
  advanced: boolean
  onChanged: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<LinkForm>(() => linkFormFrom(link))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const boardId = link.boardId

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      setEditing(false)
      onChanged()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="rounded-lg border border-slate-200 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[link.status]}`}>
          {link.status}
        </span>
        <span className="text-sm font-medium">{link.permission === 'write' ? 'Can edit' : 'View only'}</span>
        {link.label && <span className="truncate text-sm text-slate-600">· {link.label}</span>}
        {link.hasPassword && <span className="text-xs text-slate-500">· password</span>}
        <span className="ml-auto font-mono text-xs text-slate-400">…{link.tokenHint}</span>
      </div>
      <div className="mt-1 text-xs text-slate-500">
        {usage(link)}
        {link.expiresAt &&
          ` · ${link.status === 'expired' ? 'expired' : 'expires'} ${formatRelative(link.expiresAt)}`}
        {link.lastUsedAt && ` · last used ${formatRelative(link.lastUsedAt)}`}
      </div>
      {error && (
        <div className="mt-2">
          <Alert>{error}</Alert>
        </div>
      )}
      {editing ? (
        <div className="mt-3 space-y-3 border-t border-slate-100 pt-3">
          <LinkOptions form={form} onChange={setForm} advanced={advanced} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => void run(() => api.updateLink(boardId, link.id, buildLinkInput(form, advanced)))}
            >
              Save changes
            </button>
          </div>
        </div>
      ) : (
        link.status !== 'revoked' && (
          <div className="mt-2 flex flex-wrap gap-2">
            {url ? (
              <CopyButton text={url} />
            ) : (
              <span className="self-center text-xs text-slate-500">
                Link created elsewhere: it can't be shown again.
              </span>
            )}
            <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setEditing(true)}>
              Edit
            </button>
            <button
              type="button"
              className="btn-ghost px-3 py-1.5 text-xs text-rose-700"
              disabled={busy}
              onClick={() => {
                if (window.confirm('Revoke this link? People who joined through it lose access.'))
                  void run(() => api.revokeLink(boardId, link.id))
              }}
            >
              Revoke
            </button>
          </div>
        )
      )}
    </li>
  )
}

/**
 * Share links for the board owner. Guests can create basic view/edit links;
 * expiry, participant limits and passwords need an account and a saved
 * board (the backend enforces the same rule).
 */
export function ShareDialog({
  board,
  signedIn,
  onClose,
}: {
  board: Board
  signedIn: boolean
  onClose: () => void
}) {
  const advanced = signedIn && board.persistence === 'permanent'
  const [links, setLinks] = useState<ShareLink[] | null>(null)
  const [saved, setSaved] = useState(() => getSavedLinks(board.id))
  const [form, setForm] = useState<LinkForm>(emptyLinkForm)
  const [created, setCreated] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const fetchList = useCallback(
    () =>
      api.listLinks(board.id).catch((err: unknown) => {
        setError(errorMessage(err))
        return []
      }),
    [board.id],
  )
  const load = useCallback(async () => setLinks(await fetchList()), [fetchList])

  useEffect(() => {
    let cancelled = false
    fetchList().then((list) => {
      if (!cancelled) setLinks(list)
    })
    return () => {
      cancelled = true
    }
  }, [fetchList])

  const create = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await api.createLink(board.id, buildLinkInput(form, advanced))
      saveLink(board.id, {
        id: res.link.id,
        url: res.url,
        permission: res.link.permission,
        createdAt: res.link.createdAt,
      })
      setSaved(getSavedLinks(board.id))
      setCreated(res.url)
      setForm(emptyLinkForm)
      await load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const urlFor = (id: string) => saved.find((s) => s.id === id)?.url

  return (
    <Modal title="Share board" onClose={onClose} wide>
      <div className="space-y-5">
        {created && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
            <div className="mb-2 text-sm font-medium text-emerald-900">
              Link created. Anyone with it can join.
            </div>
            <div className="flex gap-2">
              <input
                className="input font-mono text-xs"
                readOnly
                value={created}
                aria-label="New share link"
                onFocus={(e) => e.currentTarget.select()}
              />
              <CopyButton text={created} label="Copy" />
            </div>
          </div>
        )}
        <section aria-labelledby="new-link">
          <h3 id="new-link" className="mb-2 text-sm font-semibold">
            New link
          </h3>
          <LinkOptions form={form} onChange={setForm} advanced={advanced} />
          {!advanced && (
            <p className="mt-2 text-xs text-slate-500">
              {signedIn
                ? 'Save the board to your account to set expiry, participant limits and passwords.'
                : 'Sign up and save the board to set expiry, participant limits and passwords.'}
            </p>
          )}
          {error && (
            <div className="mt-3">
              <Alert>{error}</Alert>
            </div>
          )}
          <div className="mt-3 flex justify-end">
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void create()}>
              {busy ? 'Creating…' : 'Create link'}
            </button>
          </div>
        </section>
        <section aria-labelledby="links">
          <h3 id="links" className="mb-2 text-sm font-semibold">
            Links
          </h3>
          {links === null ? (
            <Spinner label="Loading links" />
          ) : links.length === 0 ? (
            <p className="text-sm text-slate-500">No links yet. Create one to invite people.</p>
          ) : (
            <ul className="max-h-80 space-y-2 overflow-y-auto">
              {links.map((l) => (
                <LinkRow
                  key={`${l.id}:${l.status}:${l.uniqueCount}`}
                  link={l}
                  url={urlFor(l.id)}
                  advanced={advanced}
                  onChanged={() => void load()}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  )
}

/** Copies text and reports success, falling back to a hidden textarea. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand?.('copy') ?? false
    ta.remove()
    return ok
  }
}

export function formatRelative(iso: string, now = Date.now()): string {
  const diff = Math.round((now - new Date(iso).getTime()) / 1000)
  const abs = Math.abs(diff)
  const fmt = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`
  let s: string
  if (abs < 45) return diff >= 0 ? 'just now' : 'in a moment'
  else if (abs < 3600) s = fmt(Math.round(abs / 60), 'minute')
  else if (abs < 86400) s = fmt(Math.round(abs / 3600), 'hour')
  else if (abs < 86400 * 30) s = fmt(Math.round(abs / 86400), 'day')
  else return new Date(iso).toLocaleDateString()
  return diff >= 0 ? `${s} ago` : `in ${s}`
}

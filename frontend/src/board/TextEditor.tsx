import { useEffect, useRef } from 'react'
import type { BoardDoc } from './boardDoc'
import { useEditor } from './editorStore'
import type { Shape } from './model'

/**
 * HTML textarea overlaid on a text or sticky object while it is edited.
 * Every keystroke is applied to the object's Y.Text as a minimal diff, and
 * remote edits to the same text are merged into the textarea live, so two
 * people can type in the same note at once.
 */
export function TextEditor({ bd, shape }: { bd: BoardDoc; shape: Shape }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const viewport = useEditor((s) => s.viewport)
  const setEditingText = useEditor((s) => s.setEditingText)
  const composing = useRef(false)

  useEffect(() => {
    const ta = ref.current
    const ytext = bd.text(shape.id)
    if (!ta || !ytext) return
    ta.value = ytext.toString()
    ta.focus()
    ta.setSelectionRange(ta.value.length, ta.value.length)
    const onRemote = () => {
      if (composing.current) return
      const next = ytext.toString()
      if (ta.value === next) return
      // Keep the caret stable relative to the end when text before it changes.
      const fromEnd = ta.value.length - ta.selectionEnd
      ta.value = next
      const pos = Math.max(0, next.length - fromEnd)
      ta.setSelectionRange(pos, pos)
    }
    ytext.observe(onRemote)
    return () => ytext.unobserve(onRemote)
    // Only re-bind when a different object starts being edited.
  }, [bd, shape.id])

  if (shape.type !== 'text' && shape.type !== 'sticky') return null

  const finish = () => {
    const current = bd.get(shape.id)
    if (current && current.type === 'text' && !current.text.trim()) bd.remove([shape.id])
    bd.checkpoint()
    setEditingText(null)
  }

  const isSticky = shape.type === 'sticky'
  const pad = isSticky ? 14 : 0
  const style: React.CSSProperties = {
    position: 'absolute',
    left: shape.x * viewport.scale + viewport.x,
    top: shape.y * viewport.scale + viewport.y,
    width: (shape.width - pad * 2) * viewport.scale,
    minHeight: shape.fontSize * 1.3 * viewport.scale,
    height: isSticky ? (shape.height - pad * 2) * viewport.scale : undefined,
    transform: `rotate(${shape.rotation}deg) translate(${pad * viewport.scale}px, ${pad * viewport.scale}px)`,
    transformOrigin: 'top left',
    fontSize: shape.fontSize * viewport.scale,
    lineHeight: 1.2,
    fontFamily: 'Inter, Arial, sans-serif',
    color: shape.stroke,
    background: 'transparent',
    border: 'none',
    outline: '2px dashed #6366f1',
    outlineOffset: 4,
    resize: 'none',
    overflow: 'hidden',
    padding: 0,
    margin: 0,
    zIndex: 20,
  }

  return (
    <textarea
      ref={ref}
      aria-label={isSticky ? 'Sticky note text' : 'Text'}
      style={style}
      rows={1}
      maxLength={10000}
      placeholder={isSticky ? 'Write a note…' : 'Type something…'}
      onCompositionStart={() => (composing.current = true)}
      onCompositionEnd={(e) => {
        composing.current = false
        bd.setText(shape.id, e.currentTarget.value)
      }}
      onInput={(e) => {
        const ta = e.currentTarget
        if (!isSticky) {
          ta.style.height = 'auto'
          ta.style.height = ta.scrollHeight + 'px'
        }
        if (!composing.current) bd.setText(shape.id, ta.value)
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
          e.preventDefault()
          finish()
        }
      }}
      onBlur={finish}
    />
  )
}

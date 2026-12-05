import { fireEvent, render, screen } from '@testing-library/react'
import * as Y from 'yjs'
import { BoardDoc } from './boardDoc'
import { useEditor } from './editorStore'
import { StylePanel } from './StylePanel'
import { Toolbar } from './Toolbar'
import { useShortcuts } from './useShortcuts'

function makeDoc() {
  const bd = new BoardDoc(new Y.Doc())
  const id = bd.add({
    type: 'rect',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    rotation: 0,
    stroke: '#0f172a',
    fill: 'transparent',
    strokeWidth: 2,
    opacity: 1,
  })
  return { bd, id }
}

function Shortcuts({ bd, readOnly }: { bd: BoardDoc; readOnly: boolean }) {
  useShortcuts({ bd, readOnly, getShapes: () => bd.list(), onFit: () => {}, onZoom: () => {} })
  return null
}

beforeEach(() => useEditor.getState().reset())

describe('Toolbar', () => {
  it('selects a tool', () => {
    render(<Toolbar readOnly={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Rectangle' }))
    expect(useEditor.getState().tool).toBe('rect')
    expect(screen.getByRole('button', { name: 'Rectangle' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('disables editing tools when read-only', () => {
    render(<Toolbar readOnly />)
    expect(screen.getByRole('button', { name: 'Pencil' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Select' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Pan' })).toBeEnabled()
  })
})

describe('StylePanel', () => {
  it('applies a color to the selection', () => {
    const { bd, id } = makeDoc()
    useEditor.getState().setTool('select')
    useEditor.getState().select([id])
    render(<StylePanel bd={bd} shapes={bd.list()} readOnly={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Stroke width 8' }))
    expect(bd.get(id)).toMatchObject({ strokeWidth: 8 })
  })

  it('is hidden for read-only users', () => {
    const { bd } = makeDoc()
    const { container } = render(<StylePanel bd={bd} shapes={bd.list()} readOnly />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('keyboard shortcuts', () => {
  it('switches tools, deletes the selection and undoes', () => {
    const { bd, id } = makeDoc()
    bd.checkpoint()
    render(<Shortcuts bd={bd} readOnly={false} />)
    fireEvent.keyDown(window, { key: 'r' })
    expect(useEditor.getState().tool).toBe('rect')
    useEditor.getState().setTool('select')
    useEditor.getState().select([id])
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(bd.get(id)).toBeNull()
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true })
    expect(bd.get(id)).not.toBeNull()
  })

  it('does not edit when read-only', () => {
    const { bd, id } = makeDoc()
    bd.readOnly = true
    useEditor.getState().setTool('select')
    render(<Shortcuts bd={bd} readOnly />)
    fireEvent.keyDown(window, { key: 'p' })
    expect(useEditor.getState().tool).toBe('select')
    useEditor.getState().select([id])
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(bd.get(id)).not.toBeNull()
  })

  it('duplicates with Ctrl+D', () => {
    const { bd, id } = makeDoc()
    render(<Shortcuts bd={bd} readOnly={false} />)
    useEditor.getState().select([id])
    fireEvent.keyDown(window, { key: 'd', ctrlKey: true })
    expect(bd.list()).toHaveLength(2)
  })
})

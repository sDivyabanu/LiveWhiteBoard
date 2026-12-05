import type Konva from 'konva'
import { memo } from 'react'
import { Arrow, Ellipse, Group, Line, Rect, Text } from 'react-konva'
import type { Shape } from '../model'

interface Props {
  shape: Shape
  draggable: boolean
  /** Hide the text while it is being edited in the HTML overlay. */
  editingText: boolean
  onDragStart: (e: Konva.KonvaEventObject<DragEvent>) => void
  onDragMove: (e: Konva.KonvaEventObject<DragEvent>) => void
  onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) => void
  onTransformEnd: (e: Konva.KonvaEventObject<Event>) => void
  onDblClick: (id: string) => void
}

/**
 * Renders one board object. Every object is a Group positioned at (x, y)
 * with its id, so selection, dragging and the Transformer work uniformly.
 */
function ShapeNodeImpl({
  shape: s,
  draggable,
  editingText,
  onDragStart,
  onDragMove,
  onDragEnd,
  onTransformEnd,
  onDblClick,
}: Props) {
  const hit = Math.max(12, s.strokeWidth + 8)
  let body: React.ReactNode
  switch (s.type) {
    case 'path':
      body = (
        <Line
          points={s.points}
          stroke={s.stroke}
          strokeWidth={s.strokeWidth}
          tension={0.35}
          lineCap="round"
          lineJoin="round"
          hitStrokeWidth={hit}
          perfectDrawEnabled={false}
        />
      )
      break
    case 'rect':
      body = (
        <Rect
          width={s.width}
          height={s.height}
          cornerRadius={4}
          stroke={s.stroke}
          strokeWidth={s.strokeWidth}
          fill={s.fill === 'transparent' ? undefined : s.fill}
          hitStrokeWidth={hit}
          fillEnabled
          strokeScaleEnabled={false}
        />
      )
      break
    case 'ellipse':
      body = (
        <Ellipse
          x={s.width / 2}
          y={s.height / 2}
          radiusX={s.width / 2}
          radiusY={s.height / 2}
          stroke={s.stroke}
          strokeWidth={s.strokeWidth}
          fill={s.fill === 'transparent' ? undefined : s.fill}
          hitStrokeWidth={hit}
          strokeScaleEnabled={false}
        />
      )
      break
    case 'line':
      body = (
        <Line
          points={s.points}
          stroke={s.stroke}
          strokeWidth={s.strokeWidth}
          lineCap="round"
          hitStrokeWidth={hit}
        />
      )
      break
    case 'arrow':
      body = (
        <Arrow
          points={s.points}
          stroke={s.stroke}
          fill={s.stroke}
          strokeWidth={s.strokeWidth}
          pointerLength={Math.max(10, s.strokeWidth * 4)}
          pointerWidth={Math.max(10, s.strokeWidth * 4)}
          lineCap="round"
          hitStrokeWidth={hit}
        />
      )
      break
    case 'text':
      body = (
        <Text
          text={s.text || ' '}
          width={s.width}
          fontSize={s.fontSize}
          fontFamily="Inter, Arial, sans-serif"
          fill={s.stroke}
          lineHeight={1.2}
          visible={!editingText}
        />
      )
      break
    case 'sticky':
      body = (
        <>
          <Rect
            width={s.width}
            height={s.height}
            fill={s.fill === 'transparent' ? '#fef08a' : s.fill}
            cornerRadius={6}
            shadowColor="#0f172a"
            shadowOpacity={0.15}
            shadowBlur={10}
            shadowOffsetY={3}
          />
          <Text
            x={14}
            y={14}
            width={s.width - 28}
            height={s.height - 28}
            text={s.text}
            fontSize={s.fontSize}
            fontFamily="Inter, Arial, sans-serif"
            fill={s.stroke}
            lineHeight={1.2}
            visible={!editingText}
            ellipsis
          />
        </>
      )
      break
  }
  return (
    <Group
      id={s.id}
      name="shape"
      x={s.x}
      y={s.y}
      rotation={s.rotation}
      opacity={s.opacity}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragEnd={onDragEnd}
      onTransformEnd={onTransformEnd}
      onDblClick={() => onDblClick(s.id)}
      onDblTap={() => onDblClick(s.id)}
    >
      {body}
    </Group>
  )
}

export const ShapeNode = memo(ShapeNodeImpl)

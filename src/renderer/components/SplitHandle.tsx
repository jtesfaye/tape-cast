import { useRef, type PointerEvent as ReactPointerEvent } from 'react'

interface Props {
  /** `vertical` resizes width (col-resize, right-hand panel). `horizontal` resizes height (bottom panel). */
  orientation: 'vertical' | 'horizontal'
  label: string
  testId: string
  title: string
  value: number
  min: number
  max: number
  /** start value, pointer position at mousedown, current pointer position */
  onDrag: (start: number, origin: number, client: number) => void
  onCommit: () => void
  onReset: () => void
}

/**
 * Drag handle between two panes. The accent grip shows on hover and while dragging.
 * Double-click resets. Arrow keys nudge; Shift nudges further.
 */
export function SplitHandle({ orientation, label, testId, title, value, min, max, onDrag, onCommit, onReset }: Props) {
  const valueRef = useRef(value)
  valueRef.current = value
  const vertical = orientation === 'vertical'

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const origin = vertical ? e.clientX : e.clientY
    const start = valueRef.current
    const target = e.currentTarget
    try {
      target.setPointerCapture(e.pointerId)
    } catch {
      // synthetic events (smoke) have no active pointer
    }
    target.setAttribute('data-dragging', 'true')
    const prevCursor = document.body.style.cursor
    const prevUserSelect = document.body.style.userSelect
    document.body.style.cursor = vertical ? 'col-resize' : 'row-resize'
    document.body.style.userSelect = 'none'
    const move = (ev: PointerEvent) => onDrag(start, origin, vertical ? ev.clientX : ev.clientY)
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      try {
        target.releasePointerCapture(ev.pointerId)
      } catch {
        // not captured
      }
      target.removeAttribute('data-dragging')
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevUserSelect
      onCommit()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const nudge = (delta: number) => {
    const origin = 0
    onDrag(valueRef.current, origin, origin - delta)
    onCommit()
  }

  return (
    <div
      role="separator"
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      data-testid={testId}
      title={title}
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => {
        e.preventDefault()
        onReset()
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16
        if (vertical && e.key === 'ArrowLeft') {
          nudge(step)
          e.preventDefault()
        } else if (vertical && e.key === 'ArrowRight') {
          nudge(-step)
          e.preventDefault()
        } else if (!vertical && e.key === 'ArrowUp') {
          nudge(step)
          e.preventDefault()
        } else if (!vertical && e.key === 'ArrowDown') {
          nudge(-step)
          e.preventDefault()
        }
      }}
      className={
        vertical
          ? 'group relative z-10 w-2 shrink-0 cursor-col-resize touch-none'
          : 'group relative z-10 h-2 shrink-0 cursor-row-resize touch-none'
      }
    >
      <div
        className={
          vertical
            ? 'absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border transition-colors group-hover:w-0.5 group-hover:bg-accent group-data-[dragging=true]:w-0.5 group-data-[dragging=true]:bg-accent'
            : 'absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border transition-colors group-hover:h-0.5 group-hover:bg-accent group-data-[dragging=true]:h-0.5 group-data-[dragging=true]:bg-accent'
        }
      />
      <div
        className={
          vertical
            ? 'absolute top-1/2 left-1/2 h-8 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-transparent group-hover:bg-accent group-data-[dragging=true]:bg-accent'
            : 'absolute top-1/2 left-1/2 h-1 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full bg-transparent group-hover:bg-accent group-data-[dragging=true]:bg-accent'
        }
      />
    </div>
  )
}

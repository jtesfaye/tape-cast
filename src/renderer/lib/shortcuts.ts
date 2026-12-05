/** The subset of KeyboardEvent the handler needs (easy to fake in tests). */
export interface KeyLike {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  repeat?: boolean
  preventDefault(): void
}

/** Cmd+R (macOS) / Ctrl+R (others), without Shift/Alt (Shift is reserved for dev reload). */
export function isRunIndicatorShortcut(e: KeyLike): boolean {
  return (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'r'
}

/** Cmd+Enter (macOS) / Ctrl+Enter (others), without Shift/Alt. */
export function isRunBacktestShortcut(e: KeyLike): boolean {
  return (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === 'Enter'
}

/** Up/Down (no modifiers) steps through the trade log; ignored while typing in a form control. Returns -1 / 1 or null. */
export function tradeNavDelta(e: KeyLike & { target?: unknown }): -1 | 1 | null {
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return null
  const t = e.target as { tagName?: string; isContentEditable?: boolean } | null | undefined
  const tag = t?.tagName?.toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable) return null
  if (e.key === 'ArrowDown') return 1
  if (e.key === 'ArrowUp') return -1
  return null
}

export interface ShortcutActions {
  runIndicator: () => void
  runBacktest?: () => void
}

/**
 * Global keydown handler. Cmd/Ctrl+R runs the indicator and always prevents the default
 * (the browser/Electron "reload"). Returns true if the event was handled.
 */
export function handleGlobalShortcut(e: KeyLike, actions: ShortcutActions): boolean {
  if (isRunIndicatorShortcut(e)) {
    e.preventDefault()
    if (!e.repeat) actions.runIndicator()
    return true
  }
  if (isRunBacktestShortcut(e)) {
    e.preventDefault()
    if (!e.repeat) actions.runBacktest?.()
    return true
  }
  return false
}

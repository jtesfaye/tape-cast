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

export interface ShortcutActions {
  runIndicator: () => void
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
  return false
}

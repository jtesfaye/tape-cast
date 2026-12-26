/** The subset of KeyboardEvent the handler needs (easy to fake in tests). */
export interface KeyLike {
  key: string
  /** Physical key, when the character `key` is not `\`` (Ctrl+backtick on some layouts). */
  code?: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  repeat?: boolean
  preventDefault(): void
  stopPropagation?(): void
}

/** Cmd+R (macOS) / Ctrl+R (others), without Shift/Alt (Shift is reserved for dev reload). */
export function isRunIndicatorShortcut(e: KeyLike): boolean {
  return (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'r'
}

/** Cmd+Enter (macOS) / Ctrl+Enter (others), without Shift/Alt. */
export function isRunBacktestShortcut(e: KeyLike): boolean {
  return (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === 'Enter'
}

/** Ctrl+` on every platform (same chord VS Code uses). Cmd+` is left alone. */
export function isToggleTerminalShortcut(e: KeyLike): boolean {
  if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false
  return e.key === '`' || e.key === 'Backquote' || e.code === 'Backquote'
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
  /** Chart-view shortcuts stay the default so existing callers keep Run Indicator / Run Backtest. */
  view?: 'chat' | 'chart' | 'backtest' | 'trade-embed'
  runIndicator: () => void
  runBacktest?: () => void
  toggleTerminal?: () => void
  showChat?: () => void
  showChart?: () => void
  showBacktest?: () => void
  showTradeEmbed?: () => void
  cycleView?: (dir: 1 | -1) => void
  newSession?: () => void
  focusSearch?: () => void
  sendChat?: () => void
}

function commandKey(e: KeyLike): boolean {
  return (e.metaKey || e.ctrlKey) && !e.altKey
}

/** Cmd/Ctrl+Shift+] cycles forward, Cmd/Ctrl+Shift+[ cycles back. */
export function viewCycleDirection(e: KeyLike): 1 | -1 | null {
  if (!commandKey(e) || !e.shiftKey) return null
  if (e.key === ']' || e.key === '}' || e.code === 'BracketRight') return 1
  if (e.key === '[' || e.key === '{' || e.code === 'BracketLeft') return -1
  return null
}

/**
 * Global keydown handler. Cmd/Ctrl+R runs the indicator and always prevents the default
 * (the browser/Electron "reload"). Returns true if the event was handled.
 */
export function handleGlobalShortcut(e: KeyLike, actions: ShortcutActions): boolean {
  const view = actions.view ?? 'chart'
  if (commandKey(e) && !e.shiftKey && (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4')) {
    e.preventDefault()
    if (!e.repeat) {
      if (e.key === '1') actions.showChat?.()
      else if (e.key === '2') actions.showChart?.()
      else if (e.key === '3') actions.showBacktest?.()
      else actions.showTradeEmbed?.()
    }
    return true
  }
  const cycle = viewCycleDirection(e)
  if (cycle) {
    e.preventDefault()
    if (!e.repeat) actions.cycleView?.(cycle)
    return true
  }
  if (commandKey(e) && !e.shiftKey && e.key.toLowerCase() === 'n') {
    e.preventDefault()
    if (!e.repeat) actions.newSession?.()
    return true
  }
  if (commandKey(e) && !e.shiftKey && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    if (!e.repeat) actions.focusSearch?.()
    return true
  }
  if (isRunIndicatorShortcut(e)) {
    e.preventDefault()
    if (!e.repeat && (view === 'chart' || view === 'backtest')) actions.runIndicator()
    return true
  }
  if (isRunBacktestShortcut(e)) {
    e.preventDefault()
    if (!e.repeat) {
      if (view === 'chat') actions.sendChat?.()
      else actions.runBacktest?.()
    }
    return true
  }
  if (isToggleTerminalShortcut(e)) {
    e.preventDefault()
    e.stopPropagation?.()
    if (!e.repeat) actions.toggleTerminal?.()
    return true
  }
  return false
}

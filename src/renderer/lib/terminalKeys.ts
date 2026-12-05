/** What a keydown inside the terminal should do. Ctrl+C with no selection still interrupts the shell. */
export type TerminalKeyAction = 'copy' | 'paste' | 'pass'

export interface TerminalKeyLike {
  type?: string
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
}

export function terminalKeyAction(e: TerminalKeyLike, hasSelection: boolean): TerminalKeyAction {
  if ((e.type ?? 'keydown') !== 'keydown' || e.altKey) return 'pass'
  const key = e.key.toLowerCase()
  const accel = e.ctrlKey || e.metaKey
  if (!accel) return 'pass'
  if (key === 'v') return 'paste'
  if (key === 'c' || key === 'insert') {
    // Ctrl+C with a selection copies (IDE default). Bare Ctrl+C is SIGINT.
    // Cmd+C and Ctrl+Shift+C copy, and are swallowed even when nothing is selected.
    if (e.metaKey || e.shiftKey || hasSelection) return 'copy'
    return 'pass'
  }
  return 'pass'
}

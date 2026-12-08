import { describe, expect, it } from 'vitest'
import { terminalKeyAction, type TerminalKeyLike } from './terminalKeys'

function k(over: Partial<TerminalKeyLike>): TerminalKeyLike {
  return { type: 'keydown', key: 'c', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...over }
}

describe('terminalKeyAction', () => {
  it('copies a selection on Ctrl/Cmd+C and still lets a bare Ctrl+C interrupt', () => {
    expect(terminalKeyAction(k({ ctrlKey: true }), true)).toBe('copy')
    expect(terminalKeyAction(k({ ctrlKey: true }), false)).toBe('pass')
    expect(terminalKeyAction(k({ metaKey: true }), true)).toBe('copy')
    expect(terminalKeyAction(k({ metaKey: true }), false)).toBe('copy')
    expect(terminalKeyAction(k({ ctrlKey: true, shiftKey: true }), false)).toBe('copy')
  })

  it('pastes on Ctrl+V, Cmd+V and Ctrl+Shift+V', () => {
    expect(terminalKeyAction(k({ key: 'v', ctrlKey: true }), false)).toBe('paste')
    expect(terminalKeyAction(k({ key: 'V', metaKey: true }), false)).toBe('paste')
    expect(terminalKeyAction(k({ key: 'v', ctrlKey: true, shiftKey: true }), false)).toBe('paste')
  })

  it('passes ordinary typing, Alt chords, and non-keydown events through', () => {
    expect(terminalKeyAction(k({ key: 'a' }), false)).toBe('pass')
    expect(terminalKeyAction(k({ key: 'c', ctrlKey: true, altKey: true }), true)).toBe('pass')
    expect(terminalKeyAction(k({ type: 'keyup', ctrlKey: true, key: 'v' }), false)).toBe('pass')
  })
})

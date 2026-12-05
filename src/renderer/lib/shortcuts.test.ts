import { describe, expect, it, vi } from 'vitest'
import { handleGlobalShortcut, isRunBacktestShortcut, isRunIndicatorShortcut, tradeNavDelta, type KeyLike } from './shortcuts'

function key(over: Partial<Omit<KeyLike, 'preventDefault'>>) {
  const spy = vi.fn()
  const e: KeyLike = {
    key: 'r',
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    repeat: false,
    ...over,
    preventDefault: () => spy()
  }
  return Object.assign(e, { spy })
}

describe('Cmd/Ctrl+R shortcut', () => {
  it('runs the indicator and prevents the reload on Cmd+R and Ctrl+R', () => {
    for (const mod of [{ metaKey: true }, { ctrlKey: true }]) {
      const run = vi.fn()
      const e = key(mod)
      expect(handleGlobalShortcut(e, { runIndicator: run })).toBe(true)
      expect(e.spy).toHaveBeenCalledTimes(1)
      expect(run).toHaveBeenCalledTimes(1)
    }
  })

  it('is case-insensitive (Caps Lock)', () => {
    expect(isRunIndicatorShortcut(key({ key: 'R', metaKey: true }))).toBe(true)
  })

  it('ignores other combinations (plain R, Cmd+Shift+R dev reload, Alt, other keys)', () => {
    const run = vi.fn()
    for (const e of [
      key({}),
      key({ metaKey: true, shiftKey: true }),
      key({ ctrlKey: true, altKey: true }),
      key({ metaKey: true, key: 'e' })
    ]) {
      expect(handleGlobalShortcut(e, { runIndicator: run })).toBe(false)
      expect(e.spy).not.toHaveBeenCalled()
    }
    expect(run).not.toHaveBeenCalled()
  })

  it('key repeat is swallowed (no reload) but does not re-run', () => {
    const run = vi.fn()
    const e = key({ metaKey: true, repeat: true })
    expect(handleGlobalShortcut(e, { runIndicator: run })).toBe(true)
    expect(e.spy).toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })
})

describe('Cmd/Ctrl+Enter shortcut', () => {
  it('runs the backtest (not the indicator) and prevents the default', () => {
    for (const mod of [{ metaKey: true }, { ctrlKey: true }]) {
      const runBacktest = vi.fn()
      const runIndicator = vi.fn()
      const e = key({ key: 'Enter', ...mod })
      expect(handleGlobalShortcut(e, { runIndicator, runBacktest })).toBe(true)
      expect(e.spy).toHaveBeenCalledTimes(1)
      expect(runBacktest).toHaveBeenCalledTimes(1)
      expect(runIndicator).not.toHaveBeenCalled()
    }
  })

  it('ignores plain Enter, Shift/Alt variants and auto-repeat', () => {
    expect(isRunBacktestShortcut(key({ key: 'Enter' }))).toBe(false)
    expect(isRunBacktestShortcut(key({ key: 'Enter', metaKey: true, shiftKey: true }))).toBe(false)
    expect(isRunBacktestShortcut(key({ key: 'Enter', ctrlKey: true, altKey: true }))).toBe(false)
    const runBacktest = vi.fn()
    const e = key({ key: 'Enter', metaKey: true, repeat: true })
    expect(handleGlobalShortcut(e, { runIndicator: vi.fn(), runBacktest })).toBe(true)
    expect(runBacktest).not.toHaveBeenCalled()
  })
})

describe('trade log navigation keys', () => {
  it('Up/Down step the selection; modifiers and form controls are ignored', () => {
    expect(tradeNavDelta(key({ key: 'ArrowDown' }))).toBe(1)
    expect(tradeNavDelta(key({ key: 'ArrowUp' }))).toBe(-1)
    expect(tradeNavDelta(key({ key: 'ArrowUp', shiftKey: true }))).toBeNull()
    expect(tradeNavDelta(key({ key: 'ArrowDown', metaKey: true }))).toBeNull()
    expect(tradeNavDelta(key({ key: 'Enter' }))).toBeNull()
    for (const tagName of ['INPUT', 'select', 'TEXTAREA']) {
      expect(tradeNavDelta({ ...key({ key: 'ArrowDown' }), target: { tagName } })).toBeNull()
    }
    expect(tradeNavDelta({ ...key({ key: 'ArrowDown' }), target: { tagName: 'DIV', isContentEditable: true } })).toBeNull()
    expect(tradeNavDelta({ ...key({ key: 'ArrowDown' }), target: { tagName: 'DIV' } })).toBe(1)
  })
})

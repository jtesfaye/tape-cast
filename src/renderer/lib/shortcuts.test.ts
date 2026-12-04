import { describe, expect, it, vi } from 'vitest'
import { handleGlobalShortcut, isRunIndicatorShortcut, type KeyLike } from './shortcuts'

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

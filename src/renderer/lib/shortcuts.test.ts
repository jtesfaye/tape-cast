import { describe, expect, it, vi } from 'vitest'
import { handleGlobalShortcut, isRunBacktestShortcut, isRunIndicatorShortcut, isToggleTerminalShortcut, tradeNavDelta, viewCycleDirection, type KeyLike } from './shortcuts'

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

describe('Ctrl+` terminal shortcut', () => {
  it('toggles the terminal and stops the key reaching a focused input', () => {
    const toggle = vi.fn()
    const stop = vi.fn()
    const e = key({ key: '`', ctrlKey: true })
    e.stopPropagation = stop
    expect(handleGlobalShortcut(e, { runIndicator: vi.fn(), toggleTerminal: toggle })).toBe(true)
    expect(e.spy).toHaveBeenCalledTimes(1)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(toggle).toHaveBeenCalledTimes(1)
    expect(isToggleTerminalShortcut(key({ key: 'Dead', code: 'Backquote', ctrlKey: true }))).toBe(true)
  })

  it('ignores Cmd+`, Shift/Alt, and key repeat does not toggle twice', () => {
    expect(isToggleTerminalShortcut(key({ key: '`', metaKey: true }))).toBe(false)
    expect(isToggleTerminalShortcut(key({ key: '`', ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(isToggleTerminalShortcut(key({ key: '`', ctrlKey: true, altKey: true }))).toBe(false)
    const toggle = vi.fn()
    const e = key({ key: '`', ctrlKey: true, repeat: true })
    expect(handleGlobalShortcut(e, { runIndicator: vi.fn(), toggleTerminal: toggle })).toBe(true)
    expect(toggle).not.toHaveBeenCalled()
  })
})

describe('chat and chart view shortcuts', () => {
  it('Cmd/Ctrl+1..4 switch views, and Shift+] / [ cycle', () => {
    const showChat = vi.fn()
    const showChart = vi.fn()
    const showBacktest = vi.fn()
    const showTradeEmbed = vi.fn()
    const cycleView = vi.fn()
    const chat = key({ key: '1', metaKey: true })
    expect(handleGlobalShortcut(chat, { runIndicator: vi.fn(), showChat, showChart, showBacktest, showTradeEmbed })).toBe(true)
    expect(showChat).toHaveBeenCalledTimes(1)
    const chart = key({ key: '2', ctrlKey: true })
    expect(handleGlobalShortcut(chart, { runIndicator: vi.fn(), showChat, showChart, showBacktest, showTradeEmbed })).toBe(true)
    expect(showChart).toHaveBeenCalledTimes(1)
    const backtest = key({ key: '3', metaKey: true })
    expect(handleGlobalShortcut(backtest, { runIndicator: vi.fn(), showChat, showChart, showBacktest, showTradeEmbed })).toBe(true)
    expect(showBacktest).toHaveBeenCalledTimes(1)
    const embed = key({ key: '4', ctrlKey: true })
    expect(handleGlobalShortcut(embed, { runIndicator: vi.fn(), showChat, showChart, showBacktest, showTradeEmbed })).toBe(true)
    expect(showTradeEmbed).toHaveBeenCalledTimes(1)
    expect(viewCycleDirection(key({ key: ']', metaKey: true, shiftKey: true, code: 'BracketRight' }))).toBe(1)
    expect(viewCycleDirection(key({ key: '[', ctrlKey: true, shiftKey: true, code: 'BracketLeft' }))).toBe(-1)
    const cycle = key({ key: ']', metaKey: true, shiftKey: true })
    handleGlobalShortcut(cycle, { runIndicator: vi.fn(), cycleView })
    expect(cycleView).toHaveBeenCalledWith(1)
  })

  it('Cmd+R runs on Chart and Backtest; in chat, Enter-chord sends', () => {
    const runIndicator = vi.fn()
    const runBacktest = vi.fn()
    const sendChat = vi.fn()
    const chartRun = key({ key: 'r', metaKey: true })
    handleGlobalShortcut(chartRun, { view: 'chart', runIndicator, runBacktest, sendChat })
    expect(runIndicator).toHaveBeenCalledTimes(1)
    const backtestRun = key({ key: 'r', metaKey: true })
    handleGlobalShortcut(backtestRun, { view: 'backtest', runIndicator, runBacktest, sendChat })
    expect(runIndicator).toHaveBeenCalledTimes(2)
    const chatRun = key({ key: 'r', metaKey: true })
    handleGlobalShortcut(chatRun, { view: 'chat', runIndicator, runBacktest, sendChat })
    expect(runIndicator).toHaveBeenCalledTimes(2)
    expect(chatRun.spy).toHaveBeenCalled()
    const send = key({ key: 'Enter', metaKey: true })
    handleGlobalShortcut(send, { view: 'chat', runIndicator, runBacktest, sendChat })
    expect(sendChat).toHaveBeenCalledTimes(1)
    expect(runBacktest).not.toHaveBeenCalled()
    const btEnter = key({ key: 'Enter', metaKey: true })
    handleGlobalShortcut(btEnter, { view: 'backtest', runIndicator, runBacktest, sendChat })
    expect(runBacktest).toHaveBeenCalledTimes(1)
  })

  it('Cmd+N starts a session and Cmd+K focuses search', () => {
    const newSession = vi.fn()
    const focusSearch = vi.fn()
    handleGlobalShortcut(key({ key: 'n', metaKey: true }), { runIndicator: vi.fn(), newSession, focusSearch })
    handleGlobalShortcut(key({ key: 'k', ctrlKey: true }), { runIndicator: vi.fn(), newSession, focusSearch })
    expect(newSession).toHaveBeenCalledTimes(1)
    expect(focusSearch).toHaveBeenCalledTimes(1)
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

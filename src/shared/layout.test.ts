import { describe, expect, it } from 'vitest'
import {
  CHART_MIN_WIDTH,
  DRAWER_DEFAULT_WIDTH,
  DRAWER_MAX_WIDTH,
  DRAWER_MIN_WIDTH,
  TERMINAL_DEFAULT_HEIGHT,
  TERMINAL_MAX_HEIGHT,
  TERMINAL_MIN_HEIGHT,
  clampDrawerWidth,
  clampSidebarWidth,
  clampTerminalHeight,
  resizeByPointer,
  resizeSidebarByPointer,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH
} from './layout'

describe('clampDrawerWidth', () => {
  it('defaults and clamps to the absolute min/max', () => {
    expect(clampDrawerWidth(Number.NaN)).toBe(DRAWER_DEFAULT_WIDTH)
    expect(clampDrawerWidth(10)).toBe(DRAWER_MIN_WIDTH)
    expect(clampDrawerWidth(5000)).toBe(DRAWER_MAX_WIDTH)
    expect(clampDrawerWidth(500.4)).toBe(500)
  })

  it('keeps a minimum chart width when the row is known, but never shrinks past the drawer minimum', () => {
    const row = 1000
    const capped = row - CHART_MIN_WIDTH - 8
    expect(clampDrawerWidth(700, row)).toBe(capped)
    expect(clampDrawerWidth(400, row)).toBe(400)
    expect(clampDrawerWidth(100, 400)).toBe(DRAWER_MIN_WIDTH)
  })
})

describe('clampTerminalHeight', () => {
  it('defaults and clamps, and leaves the chart a minimum height', () => {
    expect(clampTerminalHeight(Number.NaN)).toBe(TERMINAL_DEFAULT_HEIGHT)
    expect(clampTerminalHeight(10)).toBe(TERMINAL_MIN_HEIGHT)
    expect(clampTerminalHeight(900)).toBe(TERMINAL_MAX_HEIGHT)
    expect(clampTerminalHeight(400, 500)).toBe(500 - 160)
    expect(clampTerminalHeight(80, 500)).toBe(TERMINAL_MIN_HEIGHT)
  })
})

describe('clampSidebarWidth', () => {
  it('defaults to 260 and stays inside 200–420', () => {
    expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT_WIDTH)
    expect(clampSidebarWidth(10)).toBe(SIDEBAR_MIN_WIDTH)
    expect(clampSidebarWidth(900)).toBe(SIDEBAR_MAX_WIDTH)
    expect(clampSidebarWidth(300.6)).toBe(301)
  })

  it('grows when the pointer moves right', () => {
    expect(resizeSidebarByPointer(260, 100, 140)).toBe(300)
    expect(resizeSidebarByPointer(260, 100, 40)).toBe(200)
  })
})

describe('resizeByPointer', () => {
  it('grows when the pointer moves against the panel (left or up)', () => {
    expect(resizeByPointer(384, 800, 680, (n) => n)).toBe(504)
    expect(resizeByPointer(240, 400, 460, (n) => n)).toBe(180)
    expect(resizeByPointer(384, 800, 100, (n) => clampDrawerWidth(n))).toBe(DRAWER_MAX_WIDTH)
  })
})

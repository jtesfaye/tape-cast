/** Side-panel and terminal sizes. Shared so the settings file and the renderer clamp the same way. */

export const DRAWER_DEFAULT_WIDTH = 384
export const DRAWER_MIN_WIDTH = 280
export const DRAWER_MAX_WIDTH = 720
/** Leave the candlestick chart at least this wide when the window allows it. */
export const CHART_MIN_WIDTH = 360

export const TERMINAL_DEFAULT_HEIGHT = 240
export const TERMINAL_MIN_HEIGHT = 120
export const TERMINAL_MAX_HEIGHT = 560

/** Chat session list. The conversation takes the rest of the row. */
export const SIDEBAR_DEFAULT_WIDTH = 260
export const SIDEBAR_MIN_WIDTH = 200
export const SIDEBAR_MAX_WIDTH = 420
/** Leave the chart at least this tall when the terminal is open and the window allows it. */
export const CHART_MIN_HEIGHT = 160

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.round(value) : fallback
}

/**
 * Drawer width in pixels. `containerWidth` is the chart-row width (chart + handle + drawer);
 * when it is known the drawer stops before the chart would drop under {@link CHART_MIN_WIDTH},
 * but never below {@link DRAWER_MIN_WIDTH}.
 */
export function clampDrawerWidth(width: number, containerWidth?: number): number {
  let max = DRAWER_MAX_WIDTH
  if (containerWidth !== undefined && Number.isFinite(containerWidth) && containerWidth > 0) {
    const room = Math.floor(containerWidth - CHART_MIN_WIDTH - 8)
    max = Math.min(DRAWER_MAX_WIDTH, Math.max(DRAWER_MIN_WIDTH, room))
  }
  const n = finiteOr(width, DRAWER_DEFAULT_WIDTH)
  return Math.min(max, Math.max(DRAWER_MIN_WIDTH, n))
}

/** Terminal panel height in pixels. `available` is the workspace height (chart row + terminal). */
export function clampTerminalHeight(height: number, available?: number): number {
  let max = TERMINAL_MAX_HEIGHT
  if (available !== undefined && Number.isFinite(available) && available > 0) {
    const room = Math.floor(available - CHART_MIN_HEIGHT)
    max = Math.min(TERMINAL_MAX_HEIGHT, Math.max(TERMINAL_MIN_HEIGHT, room))
  }
  const n = finiteOr(height, TERMINAL_DEFAULT_HEIGHT)
  return Math.min(max, Math.max(TERMINAL_MIN_HEIGHT, n))
}

/**
 * Pointer drag for a splitter whose positive direction is opposite the pointer:
 * moving left grows the right-hand drawer, moving up grows the bottom terminal.
 * `origin` is the pointer position at drag start, `client` is the current one.
 */
export function resizeByPointer(start: number, origin: number, client: number, clamp: (n: number) => number): number {
  return clamp(start + (origin - client))
}

/** Left sidebar: dragging right grows it (the opposite of the right-hand drawer). */
export function resizeSidebarByPointer(start: number, origin: number, client: number): number {
  return clampSidebarWidth(start + (client - origin))
}

export function clampSidebarWidth(width: number): number {
  const n = finiteOr(width, SIDEBAR_DEFAULT_WIDTH)
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, n))
}

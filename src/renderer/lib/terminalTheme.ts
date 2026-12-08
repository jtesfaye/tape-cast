import type { ThemeName } from '@shared/types'

/** ANSI colors for xterm.js. Background matches the chart surface so the panel follows the app theme. */
export interface XtermTheme {
  background: string
  foreground: string
  cursor: string
  cursorAccent: string
  selectionBackground: string
  black: string
  red: string
  green: string
  yellow: string
  blue: string
  magenta: string
  cyan: string
  white: string
  brightBlack: string
  brightRed: string
  brightGreen: string
  brightYellow: string
  brightBlue: string
  brightMagenta: string
  brightCyan: string
  brightWhite: string
}

const DARK: XtermTheme = {
  background: '#0d1017',
  foreground: '#cfd5df',
  cursor: '#cfd5df',
  cursorAccent: '#0d1017',
  selectionBackground: 'rgba(59, 111, 212, 0.35)',
  black: '#1a1e27',
  red: '#e06c75',
  green: '#7dcea0',
  yellow: '#e5c07b',
  blue: '#61afef',
  magenta: '#c678dd',
  cyan: '#56b6c2',
  white: '#d7dde7',
  brightBlack: '#5c6575',
  brightRed: '#ff7b86',
  brightGreen: '#98e0b4',
  brightYellow: '#f0d399',
  brightBlue: '#8cc4f7',
  brightMagenta: '#d7a0ea',
  brightCyan: '#7fd0da',
  brightWhite: '#ffffff'
}

const LIGHT: XtermTheme = {
  background: '#fafbfc',
  foreground: '#1d2330',
  cursor: '#1d2330',
  cursorAccent: '#fafbfc',
  selectionBackground: 'rgba(47, 98, 201, 0.25)',
  black: '#1d2330',
  red: '#c23f45',
  green: '#16866a',
  yellow: '#a16207',
  blue: '#1f5fc4',
  magenta: '#8a3fb5',
  cyan: '#0f766e',
  white: '#f4f5f7',
  brightBlack: '#5c6575',
  brightRed: '#d4565c',
  brightGreen: '#1a9a78',
  brightYellow: '#b45309',
  brightBlue: '#2f62c9',
  brightMagenta: '#a855b5',
  brightCyan: '#0e8a80',
  brightWhite: '#ffffff'
}

export function xtermTheme(theme: ThemeName): XtermTheme {
  return theme === 'light' ? LIGHT : DARK
}

export const TERMINAL_FONT_FAMILY = 'Menlo, Monaco, "SF Mono", "Cascadia Code", Consolas, "Liberation Mono", monospace'
export const TERMINAL_FONT_SIZE = 13

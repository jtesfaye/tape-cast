import type { ThemeName } from '@shared/types'

export interface ChartColors {
  background: string
  text: string
  grid: string
  border: string
  crosshair: string
  up: string
  down: string
  volUp: string
  volDown: string
}

const DARK: ChartColors = {
  background: '#0d1017',
  text: '#8f98a8',
  grid: 'rgba(143,152,168,0.07)',
  border: '#232a36',
  crosshair: '#566074',
  up: '#3f9e82',
  down: '#c4585a',
  volUp: 'rgba(63,158,130,0.28)',
  volDown: 'rgba(196,88,90,0.28)'
}

const LIGHT: ChartColors = {
  background: '#fafbfc',
  text: '#4a5363',
  grid: 'rgba(74,83,99,0.09)',
  border: '#d6dae1',
  crosshair: '#8a93a3',
  up: '#16866a',
  down: '#c23f45',
  volUp: 'rgba(22,134,106,0.25)',
  volDown: 'rgba(194,63,69,0.25)'
}

export const chartColors = (t: ThemeName): ChartColors => (t === 'dark' ? DARK : LIGHT)

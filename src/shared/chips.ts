import type { ChipState } from './agent'

export interface ChartChipInput {
  datasetName: string
  timeframe: string
  firstBar: number | null
  lastBar: number | null
  visibleFrom: number | null
  visibleTo: number | null
  lastPrice: number | null
}

export interface ScriptChipInput {
  indicatorPath: string | null
  indicatorParams: Record<string, unknown>
  strategyPath: string | null
}

export interface IndicatorRunSummary {
  script: string
  lines: number
  zones: number
  levels: number
  markers: number
  execMs: number | null
}

export interface BacktestRunSummary {
  strategy: string
  params: Record<string, unknown>
  windowLabel: string
  netPnl: number
  winRate: number
  profitFactor: number | null
  maxDrawdown: number
  trades: number
  outputPath: string
}

export interface LastRunChipInput {
  indicator?: IndicatorRunSummary | null
  backtest?: BacktestRunSummary | null
}

const iso = (t: number | null): string => (t == null ? 'n/a' : new Date(t * 1000).toISOString())

export function chartChipText(c: ChartChipInput): string {
  return [
    'Chart:',
    `- dataset: ${c.datasetName}`,
    `- timeframe: ${c.timeframe}`,
    `- loaded window: ${iso(c.firstBar)} .. ${iso(c.lastBar)}`,
    `- visible range: ${iso(c.visibleFrom)} .. ${iso(c.visibleTo)}`,
    `- last price: ${c.lastPrice == null ? 'n/a' : c.lastPrice}`
  ].join('\n')
}

export function scriptChipText(s: ScriptChipInput): string {
  const params = Object.keys(s.indicatorParams).length ? JSON.stringify(s.indicatorParams) : '{}'
  return [
    'Script:',
    `- indicator: ${s.indicatorPath ?? 'none'}`,
    `- indicator params: ${params}`,
    `- strategy: ${s.strategyPath ?? 'none'}`
  ].join('\n')
}

export function lastRunChipText(r: LastRunChipInput): string {
  const lines: string[] = ['Last run:']
  if (r.indicator) {
    const ms = r.indicator.execMs == null ? 'n/a' : `${r.indicator.execMs} ms`
    lines.push(
      `- indicator ${r.indicator.script}: lines=${r.indicator.lines} zones=${r.indicator.zones} levels=${r.indicator.levels} markers=${r.indicator.markers} exec=${ms}`
    )
  } else lines.push('- indicator: none')
  if (r.backtest) {
    const pf = r.backtest.profitFactor == null ? 'null' : String(r.backtest.profitFactor)
    lines.push(
      `- backtest ${r.backtest.strategy}: params=${JSON.stringify(r.backtest.params)} window=${r.backtest.windowLabel} net_pnl=${r.backtest.netPnl} win_rate=${r.backtest.winRate} profit_factor=${pf} max_drawdown=${r.backtest.maxDrawdown} trades=${r.backtest.trades} output=${r.backtest.outputPath}`
    )
  } else lines.push('- backtest: none')
  return lines.join('\n')
}

export function lastErrorChipText(traceback: string): string {
  return `Last error:\n${traceback.trim()}`
}

export function screenshotChipText(path: string): string {
  return `Chart screenshot (read this image file):\n${path}`
}

/** The exact block appended to a user message. Empty when nothing is enabled. */
export function workshopContext(parts: string[]): string {
  const body = parts.map((p) => p.trim()).filter(Boolean)
  if (!body.length) return ''
  return `<workshop-context>\n${body.join('\n\n')}\n</workshop-context>`
}

export function chipParts(
  chips: ChipState,
  sources: {
    chart?: string
    script?: string
    lastRun?: string
    lastError?: string
    screenshot?: string
  }
): string[] {
  const out: string[] = []
  if (chips.chart && sources.chart) out.push(sources.chart)
  if (chips.script && sources.script) out.push(sources.script)
  if (chips.lastRun && sources.lastRun) out.push(sources.lastRun)
  if (chips.lastError && sources.lastError) out.push(sources.lastError)
  if (chips.screenshot && sources.screenshot) out.push(sources.screenshot)
  return out
}

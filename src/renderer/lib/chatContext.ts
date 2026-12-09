import type { ChipState } from '@shared/agent'
import {
  chartChipText,
  chipParts,
  lastErrorChipText,
  lastRunChipText,
  screenshotChipText,
  scriptChipText,
  workshopContext
} from '@shared/chips'
import { datasetLabel } from './format'
import { DEFAULT_DATASET_LABEL, DEFAULT_DATASET_PATH } from '@shared/types'
import { getChartHandle } from '../chart/chartHandle'
import { useAppStore } from '../store/useAppStore'
import { useBacktestStore } from '../store/useBacktestStore'
import { useScriptStore } from '../store/useScriptStore'

function timeAt(logical: number | null): number | null {
  const bars = useAppStore.getState().bars
  if (logical == null || !bars.length) return null
  const i = Math.min(bars.length - 1, Math.max(0, Math.round(logical)))
  return bars[i]?.time ?? null
}

export interface ContextPreview {
  chart: string
  script: string
  lastRun: string
  lastError: string
  screenshot: string
  block: string
}

/** The exact text each chip will append. The popover and the send path both use this. */
export function contextPreview(chips: ChipState, screenshotPath: string | null): ContextPreview {
  const app = useAppStore.getState()
  const script = useScriptStore.getState()
  const bt = useBacktestStore.getState()
  const range = getChartHandle()?.timeScale().getVisibleLogicalRange()
  const last = app.bars[app.bars.length - 1]
  const out = script.lastOutput
  const chart = chartChipText({
    datasetName: datasetLabel(app.datasetPath, DEFAULT_DATASET_PATH, DEFAULT_DATASET_LABEL),
    timeframe: app.barsTimeframe,
    firstBar: app.bars[0]?.time ?? app.meta?.first_time ?? null,
    lastBar: last?.time ?? app.meta?.last_time ?? null,
    visibleFrom: timeAt(range?.from ?? null),
    visibleTo: timeAt(range?.to ?? null),
    lastPrice: last?.close ?? null
  })
  const scriptText = scriptChipText({
    indicatorPath: script.activeScriptPath,
    indicatorParams: script.paramOverrides,
    strategyPath: bt.strategyPath
  })
  const result = bt.result
  const lastRun = lastRunChipText({
    indicator: out
      ? {
          script: out.meta.script_name,
          lines: out.overlays.lines.length,
          zones: out.overlays.zones.length,
          levels: out.overlays.horizontal_levels.length,
          markers: out.overlays.markers.length,
          execMs: out.meta.execution_ms
        }
      : null,
    backtest: result
      ? {
          strategy: result.meta?.script_name ?? bt.strategyPath ?? 'strategy',
          params: result.meta?.params ?? bt.paramOverrides,
          windowLabel: `${app.barsTimeframe}`,
          netPnl: result.summary.net_pnl,
          winRate: result.summary.win_rate,
          profitFactor: result.summary.profit_factor,
          maxDrawdown: result.summary.max_drawdown,
          trades: result.summary.total_trades,
          outputPath: 'backtest_output.json'
        }
      : null
  })
  const traceback =
    (script.scriptStatus.kind === 'error' ? script.scriptStatus.traceback : null) ||
    (bt.status.kind === 'error' ? bt.status.traceback : null) ||
    ''
  const lastError = traceback ? lastErrorChipText(traceback) : 'Last error:\n(no error)'
  const screenshot = screenshotChipText(screenshotPath ?? '(chart not captured yet)')
  const block = workshopContext(
    chipParts(chips, {
      chart,
      script: scriptText,
      lastRun,
      lastError: traceback ? lastError : '',
      screenshot: screenshotPath ? screenshot : ''
    })
  )
  return { chart, script: scriptText, lastRun, lastError, screenshot, block }
}

export function currentErrorText(): string {
  const script = useScriptStore.getState().scriptStatus
  const bt = useBacktestStore.getState().status
  if (script.kind === 'error') return script.traceback
  if (bt.kind === 'error') return bt.traceback
  return ''
}

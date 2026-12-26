import { formatBacktestDataLine } from '@shared/customRange'
import { useAppStore } from '../store/useAppStore'
import { formatStamp } from '../lib/format'
import { ScriptPanel } from './ScriptPanel'
import { BacktestPanel } from './BacktestPanel'

/** Full-width workspace: indicator scripts on the left, strategy results on the right. */
export function BacktestView() {
  const meta = useAppStore((s) => s.meta)
  const tf = useAppStore((s) => s.barsTimeframe)
  const loading = useAppStore((s) => s.loading)
  const rangePreset = useAppStore((s) => s.rangePreset)
  const customRange = useAppStore((s) => s.customRange)
  const windowLine = meta
    ? formatBacktestDataLine({
        timeframe: tf,
        custom:
          rangePreset === 'custom' && customRange
            ? { start: customRange.start, end: customRange.end, truncated: Boolean(meta.truncated) }
            : null,
        startText: formatStamp(meta.first_time, tf),
        endText: formatStamp(meta.last_time, tf),
        bars: meta.bar_count
      })
    : loading
      ? 'Loading chart window…'
      : 'No chart window loaded'

  return (
    <div className="relative flex h-full w-full min-h-0 min-w-0 flex-1 flex-col bg-bg" data-testid="backtest-view">
      <div className="flex shrink-0 items-center gap-3 border-b border-border bg-panel px-3 py-1.5 text-xs">
        <span className="shrink-0 font-medium">Backtest</span>
        <span className="min-w-0 truncate text-muted" data-testid="backtest-window" title={windowLine}>
          Uses the chart window · {windowLine}
        </span>
      </div>
      <div className="flex min-h-0 flex-1" data-testid="backtest-workspace">
        <section className="flex w-[min(440px,40%)] min-w-[280px] shrink-0 flex-col border-r border-border bg-panel" data-testid="backtest-scripts">
          <div className="shrink-0 border-b border-border px-3 py-2 text-xs text-fg">Script & Parameters</div>
          <ScriptPanel />
        </section>
        <section className="flex min-w-0 flex-1 flex-col bg-panel" data-testid="backtest-results-pane">
          <div className="shrink-0 border-b border-border px-3 py-2 text-xs text-fg">Backtest Results</div>
          <BacktestPanel />
        </section>
      </div>
    </div>
  )
}

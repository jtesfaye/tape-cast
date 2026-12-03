import { DEFAULT_MAX_BARS } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { formatStamp } from '../lib/format'

export function StatusBar() {
  const meta = useAppStore((s) => s.meta)
  const loading = useAppStore((s) => s.loading)
  const tf = useAppStore((s) => s.barsTimeframe)

  return (
    <footer className="flex h-6 shrink-0 items-center gap-4 border-t border-border bg-panel px-3 text-[11px] text-muted">
      {meta ? (
        <>
          <span>
            <b className="text-fg">{meta.bar_count.toLocaleString()}</b> bars {tf}
            {meta.total_bars_available > meta.bar_count && ` of ${meta.total_bars_available.toLocaleString()}`}
          </span>
          <span>
            {formatStamp(meta.first_time, tf)} → {formatStamp(meta.last_time, tf)}
          </span>
          <span>window {meta.window_days.toLocaleString()} d</span>
          {meta.truncated && (
            <span className="text-amber-500">
              capped at the most recent {DEFAULT_MAX_BARS.toLocaleString()} bars
            </span>
          )}
          <span>{meta.cache_hit ? 'cached' : 'built'} · {meta.elapsed_ms} ms</span>
        </>
      ) : (
        <span>{loading ? 'Loading…' : 'No data loaded'}</span>
      )}
      <div className="flex-1" />
      <span>{tf === '1D' ? 'Daily bars: CME trade date' : 'Times in ET (America/New_York)'}</span>
    </footer>
  )
}

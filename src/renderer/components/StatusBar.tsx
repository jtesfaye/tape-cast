import { DEFAULT_MAX_BARS } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { formatStamp } from '../lib/format'

/** 24px, single line. Secondary details only appear at >= 1280px (xl). */
export function StatusBar() {
  const meta = useAppStore((s) => s.meta)
  const loading = useAppStore((s) => s.loading)
  const tf = useAppStore((s) => s.barsTimeframe)
  const rangeNotice = useAppStore((s) => s.rangeNotice)

  return (
    <footer className="flex h-6 shrink-0 items-center gap-4 overflow-hidden whitespace-nowrap border-t border-border bg-panel px-3 text-[11px] text-muted">
      {meta ? (
        <>
          <span className="shrink-0">
            <b className="text-fg">{meta.bar_count.toLocaleString()}</b> bars {tf}
            {meta.total_bars_available > meta.bar_count && ` of ${meta.total_bars_available.toLocaleString()}`}
          </span>
          <span className="min-w-0 truncate">
            {formatStamp(meta.first_time, tf)} → {formatStamp(meta.last_time, tf)}
          </span>
          <span className="hidden shrink-0 xl:inline">window {meta.window_days.toLocaleString()} d</span>
          {meta.truncated && (
            <span
              className="shrink-0 text-amber-500"
              title={rangeNotice ?? `capped at the most recent ${DEFAULT_MAX_BARS.toLocaleString()} bars`}
            >
              capped<span className="hidden xl:inline"> at the most recent {DEFAULT_MAX_BARS.toLocaleString()} bars</span>
            </span>
          )}
          <span className="hidden shrink-0 xl:inline">
            {meta.cache_hit ? 'cached' : 'built'} · {meta.elapsed_ms} ms
          </span>
        </>
      ) : (
        <span>{loading ? 'Loading…' : 'No data loaded'}</span>
      )}
      <div className="min-w-0 flex-1" />
      <span className="shrink-0">
        {tf === '1D' ? (
          'Daily bars: CME trade date'
        ) : (
          <>
            Times in ET<span className="hidden xl:inline"> (America/New_York)</span>
          </>
        )}
      </span>
    </footer>
  )
}

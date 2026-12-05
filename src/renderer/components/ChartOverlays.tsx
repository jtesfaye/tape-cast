import { useAppStore } from '../store/useAppStore'
import { BacktestErrorToast, ScriptErrorToast } from './ScriptErrorToast'

/** Non-blocking loading/progress chip and error banner drawn over the chart. */
export function ChartOverlays() {
  const loading = useAppStore((s) => s.loading)
  const progress = useAppStore((s) => s.progress)
  const error = useAppStore((s) => s.error)
  const hasBars = useAppStore((s) => s.bars.length > 0)
  const pickAndOpen = useAppStore((s) => s.pickAndOpen)

  return (
    <>
      {loading && (
        <div className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded border border-border bg-panel/95 px-3 py-1.5 text-xs shadow">
          {progress
            ? `Building cache (first run only)… ${progress.done.toLocaleString()} / ${progress.total.toLocaleString()} days`
            : 'Loading…'}
        </div>
      )}
      {!loading && !hasBars && !error && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-muted">
          No data loaded
        </div>
      )}
      <div className="absolute bottom-3 left-3 z-10 flex flex-col items-start gap-2">
      <ScriptErrorToast />
      <BacktestErrorToast />
      {error && (
        <div className="max-w-xl rounded border border-red-500/50 bg-panel/95 p-3 text-xs shadow">
          <div className="mb-1 font-semibold text-red-400">
            {error.code === 'SOURCE_NOT_FOUND' ? 'Dataset not available' : 'Could not load data'}
          </div>
          <div className="text-fg">{error.message}</div>
          {error.detail && (
            <details className="mt-1 text-muted">
              <summary className="cursor-pointer">Details</summary>
              <pre className="mt-1 max-h-48 select-text overflow-auto whitespace-pre-wrap">{error.detail}</pre>
            </details>
          )}
          <div className="mt-2 flex gap-2">
            <button
              className="rounded border border-border px-2 py-1 hover:bg-hover"
              onClick={() => void pickAndOpen('file')}
            >
              Open file…
            </button>
            <button
              className="rounded border border-border px-2 py-1 hover:bg-hover"
              onClick={() => void pickAndOpen('folder')}
            >
              Open folder…
            </button>
          </div>
        </div>
      )}
      </div>
    </>
  )
}

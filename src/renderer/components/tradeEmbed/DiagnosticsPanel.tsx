import type { TradeEmbedReport } from '@shared/tradeEmbed'
import { diagnosticEntries, isRecord, reportSections } from '../../lib/tradeEmbedFormat'

function ValueView({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="text-muted">—</span>
  if (typeof value === 'boolean') return <span>{value ? 'yes' : 'no'}</span>
  if (typeof value === 'number') return <span className="tabular-nums">{Number.isFinite(value) ? String(value) : '—'}</span>
  if (typeof value === 'string') return <span className="break-words">{value}</span>
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-muted">empty</span>
    if (value.every((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v))) {
      return <span className="break-words">{value.map((v) => String(v)).join(', ')}</span>
    }
    return (
      <div className="flex flex-col gap-1">
        {value.map((item, i) => (
          <div key={i} className="rounded border border-border/70 bg-bg/40 px-2 py-1">
            <ValueView value={item} />
          </div>
        ))}
      </div>
    )
  }
  if (isRecord(value)) {
    const rows = diagnosticEntries(value)
    if (rows.length === 0) return <span className="text-muted">empty</span>
    return (
      <div className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-3 gap-y-1">
        {rows.map((r) => (
          <div key={r.key} className="contents">
            <div className="truncate text-muted" title={r.key}>{r.key}</div>
            <div className="min-w-0">
              <ValueView value={r.value} />
            </div>
          </div>
        ))}
      </div>
    )
  }
  return <span>{String(value)}</span>
}

export function DiagnosticsPanel({ report }: { report: TradeEmbedReport | null }) {
  const sections = reportSections(report)
  if (!report) {
    return (
      <div className="flex flex-1 items-center justify-center text-xs text-muted" data-testid="diagnostics-empty">
        Open a Trade Embed run to see diagnostics.
      </div>
    )
  }
  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-1 md:grid-cols-2" data-testid="diagnostics-panel">
      {sections.map((s) => (
        <section key={s.id} className="rounded border border-border bg-panel p-3" data-testid={`diag-${s.id}`}>
          <h3 className="mb-2 text-[11px] uppercase tracking-wide text-muted">{s.title}</h3>
          <div className="text-[12px]">
            <ValueView value={s.value} />
          </div>
        </section>
      ))}
    </div>
  )
}

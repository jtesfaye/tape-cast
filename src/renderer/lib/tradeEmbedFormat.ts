import type { TradeEmbedPoint, TradeEmbedReport } from '@shared/tradeEmbed'

export const CLUSTER_COLORS = ['#3b82f6', '#f59e0b', '#22c55e', '#ef4444', '#a855f7', '#14b8a6', '#f97316', '#e879f9']

export function clusterColor(id: number): string {
  const i = ((id % CLUSTER_COLORS.length) + CLUSTER_COLORS.length) % CLUSTER_COLORS.length
  return CLUSTER_COLORS[i]
}

export function pnlColor(pnl: number): string {
  if (pnl > 0) return '#22c55e'
  if (pnl < 0) return '#ef4444'
  return '#94a3b8'
}

export function sideColor(side: string): string {
  return side === 'SHORT' ? '#f97316' : '#38bdf8'
}

export function rColor(r: number | null): string {
  if (r === null || !Number.isFinite(r)) return '#94a3b8'
  return pnlColor(r)
}

export function pointColor(p: TradeEmbedPoint, colorBy: 'cluster' | 'pnl' | 'r' | 'side'): string {
  if (colorBy === 'pnl') return pnlColor(p.pnl)
  if (colorBy === 'r') return rColor(p.r_multiple)
  if (colorBy === 'side') return sideColor(p.side)
  return clusterColor(p.cluster_id)
}

export function fmtNum(v: unknown, digits = 2): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—'
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function fmtPct(v: unknown): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—'
  return `${(v * 100).toFixed(1)}%`
}

export function fmtUsd(v: unknown): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—'
  const n = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return v < 0 ? `-$${n}` : `$${n}`
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

/** Flatten a diagnostics section into readable rows. Nested objects stay nested. */
export function diagnosticEntries(value: unknown): { key: string; value: unknown }[] {
  if (value === null || value === undefined) return []
  if (!isRecord(value)) return [{ key: 'value', value }]
  return Object.entries(value).map(([key, v]) => ({ key, value: v }))
}

export function reportSections(report: TradeEmbedReport | null): { id: string; title: string; value: unknown }[] {
  if (!report) return []
  return [
    { id: 'meta', title: 'Meta', value: report.meta },
    { id: 'retrieval', title: 'Retrieval', value: report.retrieval },
    { id: 'clustering', title: 'Clustering', value: report.clustering },
    { id: 'confounders', title: 'Confounders', value: report.confounders },
    { id: 'dual_space', title: 'Dual space', value: report.dual_space },
    { id: 'skipped_toxicity', title: 'Skipped toxicity', value: report.skipped_toxicity }
  ]
}

export function progressLabel(done: number, total: number, stage: string): string {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0
  return stage ? `${stage} · ${done}/${total} (${pct}%)` : `${done}/${total} (${pct}%)`
}

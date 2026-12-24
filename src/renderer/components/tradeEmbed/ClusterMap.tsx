import { useMemo, useState } from 'react'
import type { TradeEmbedCluster, TradeEmbedColorBy, TradeEmbedPoint } from '@shared/tradeEmbed'
import { clusterColor, fmtNum, fmtPct, fmtUsd, pointColor } from '../../lib/tradeEmbedFormat'

const PAD = 28

export function ClusterMap({
  points,
  clusters,
  colorBy,
  selectedId,
  clusterFilter,
  onSelect,
  onCluster
}: {
  points: TradeEmbedPoint[]
  clusters: TradeEmbedCluster[]
  colorBy: TradeEmbedColorBy
  selectedId: string | null
  clusterFilter: number | null
  onSelect: (id: string) => void
  onCluster: (id: number | null) => void
}) {
  const [hover, setHover] = useState<TradeEmbedPoint | null>(null)
  const width = 640
  const height = 420

  const layout = useMemo(() => {
    if (points.length === 0) return { sx: () => 0, sy: () => 0 }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const p of points) {
      minX = Math.min(minX, p.x)
      maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y)
      maxY = Math.max(maxY, p.y)
    }
    const dx = maxX - minX || 1
    const dy = maxY - minY || 1
    const sx = (x: number) => PAD + ((x - minX) / dx) * (width - PAD * 2)
    const sy = (y: number) => height - PAD - ((y - minY) / dy) * (height - PAD * 2)
    return { sx, sy }
  }, [points])

  return (
    <div className="flex min-h-0 flex-1 gap-3" data-testid="cluster-map">
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden rounded border border-border bg-bg">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-full w-full" role="img" aria-label="Trade cluster map">
          <rect x="0" y="0" width={width} height={height} fill="transparent" />
          {clusters.map((c) => (
            <g key={`c-${c.cluster_id}`}>
              <circle
                cx={layout.sx(c.centroid[0])}
                cy={layout.sy(c.centroid[1])}
                r="10"
                fill="none"
                stroke={clusterColor(c.cluster_id)}
                strokeDasharray="3 3"
                opacity={clusterFilter !== null && clusterFilter !== c.cluster_id ? 0.2 : 0.7}
              />
            </g>
          ))}
          {points.map((p) => {
            const dim = clusterFilter !== null && p.cluster_id !== clusterFilter
            const selected = p.trade_id === selectedId
            return (
              <circle
                key={p.trade_id}
                data-testid={`cluster-point-${p.trade_id}`}
                cx={layout.sx(p.x)}
                cy={layout.sy(p.y)}
                r={selected ? 7 : 5}
                fill={pointColor(p, colorBy)}
                stroke={selected ? '#fff' : 'transparent'}
                strokeWidth={selected ? 1.5 : 0}
                opacity={dim ? 0.18 : 0.92}
                className="cursor-pointer"
                onMouseEnter={() => setHover(p)}
                onMouseLeave={() => setHover((h) => (h?.trade_id === p.trade_id ? null : h))}
                onClick={() => onSelect(p.trade_id)}
              />
            )
          })}
        </svg>
        {hover && (
          <div
            data-testid="cluster-tooltip"
            className="pointer-events-none absolute left-2 top-2 rounded border border-border bg-panel/95 px-2 py-1 text-[11px] shadow"
          >
            <div className="font-medium">{hover.trade_id} · {hover.side}</div>
            <div className="text-muted">
              PnL {fmtUsd(hover.pnl)} · R {fmtNum(hover.r_multiple)} · cluster {hover.cluster_id}
            </div>
          </div>
        )}
        {points.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-muted">No projection points</div>
        )}
      </div>
      <div className="flex w-64 shrink-0 flex-col overflow-hidden rounded border border-border bg-panel" data-testid="cluster-legend">
        <div className="border-b border-border px-2 py-1.5 text-[10px] uppercase tracking-wide text-muted">Clusters</div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <button
            className={`flex w-full items-center justify-between px-2 py-1 text-left text-[11px] hover:bg-hover ${clusterFilter === null ? 'text-fg' : 'text-muted'}`}
            onClick={() => onCluster(null)}
          >
            All trades
            <span className="tabular-nums">{points.length}</span>
          </button>
          {clusters.map((c) => (
            <button
              key={c.cluster_id}
              data-testid={`cluster-row-${c.cluster_id}`}
              className={`flex w-full flex-col gap-0.5 px-2 py-1.5 text-left text-[11px] hover:bg-hover ${clusterFilter === c.cluster_id ? 'bg-hover' : ''}`}
              onClick={() => onCluster(clusterFilter === c.cluster_id ? null : c.cluster_id)}
            >
              <div className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ background: clusterColor(c.cluster_id) }} />
                <span className="min-w-0 flex-1 truncate">{c.label || `cluster ${c.cluster_id}`}</span>
                <span className="tabular-nums text-muted">{c.count}</span>
              </div>
              <div className="pl-3.5 text-[10px] text-muted">
                win {fmtPct(c.win_rate)} · net {fmtUsd(c.net_pnl)} · avg R {fmtNum(c.avg_r)}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

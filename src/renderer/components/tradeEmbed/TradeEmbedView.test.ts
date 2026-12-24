import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { TradeEmbedReport } from '@shared/tradeEmbed'
import { DiagnosticsPanel } from './DiagnosticsPanel'
import { ClusterMap } from './ClusterMap'
import { diagnosticEntries, pointColor, progressLabel, reportSections } from '../../lib/tradeEmbedFormat'

const report: TradeEmbedReport = {
  meta: {
    run_id: 'run-1',
    trade_count: 4,
    timeframes: { exec: '5m', inter: '15m', higher: '1h', combo: '5m+15m' },
    spaces: ['vec_regime', 'vec_exec'],
    created_at: '2026-12-24T00:00:00Z'
  },
  retrieval: { k: 8, notes: null },
  clustering: { n_clusters: 2, silhouette: 0.42 },
  confounders: { roll_jumps: 0 },
  dual_space: null,
  skipped_toxicity: null
}

describe('Trade Embed rendering helpers', () => {
  it('builds diagnostic sections even when optional fields are null', () => {
    const sections = reportSections(report)
    expect(sections.map((s) => s.id)).toEqual(['meta', 'retrieval', 'clustering', 'confounders', 'dual_space', 'skipped_toxicity'])
    expect(diagnosticEntries(null)).toEqual([])
    expect(progressLabel(2, 5, 'encode')).toBe('encode · 2/5 (40%)')
  })

  it('colors points by cluster, pnl, R, and side', () => {
    const p = {
      trade_id: 'T-001', x: 0, y: 0, cluster_id: 1, side: 'SHORT', pnl: -2, pnl_points: -0.1,
      r_multiple: -0.2, mae: -1, mfe: 0.2, entry_time: 1, exit_time: 2, exit_reason: 'sl', tags: []
    }
    expect(pointColor(p, 'cluster')).toMatch(/^#/)
    expect(pointColor(p, 'pnl')).toBe('#ef4444')
    expect(pointColor({ ...p, pnl: 3 }, 'pnl')).toBe('#22c55e')
    expect(pointColor(p, 'side')).toBe('#f97316')
  })
})

describe('Trade Embed view markup', () => {
  it('renders diagnostics panels for every report section, including nulls', () => {
    const html = renderToStaticMarkup(createElement(DiagnosticsPanel, { report }))
    expect(html).toContain('data-testid="diagnostics-panel"')
    expect(html).toContain('data-testid="diag-meta"')
    expect(html).toContain('data-testid="diag-skipped_toxicity"')
    expect(html).toContain('run-1')
    expect(html).toContain('—')
  })

  it('renders an empty diagnostics state when no report is loaded', () => {
    const html = renderToStaticMarkup(createElement(DiagnosticsPanel, { report: null }))
    expect(html).toContain('data-testid="diagnostics-empty"')
  })

  it('renders the cluster map, legend, and trade points from a projection payload', () => {
    const html = renderToStaticMarkup(
      createElement(ClusterMap, {
        points: [
          {
            trade_id: 'T-001', x: -1, y: 0.5, cluster_id: 0, side: 'LONG', pnl: 10, pnl_points: 0.5,
            r_multiple: 0.2, mae: -0.1, mfe: 0.4, entry_time: 1, exit_time: 2, exit_reason: 'tp', tags: []
          }
        ],
        clusters: [{ cluster_id: 0, label: 'cluster 0', count: 1, win_rate: 1, avg_pnl: 10, net_pnl: 10, avg_r: 0.2, centroid: [-1, 0.5] }],
        colorBy: 'cluster',
        selectedId: 'T-001',
        clusterFilter: null,
        onSelect: () => undefined,
        onCluster: () => undefined
      })
    )
    expect(html).toContain('data-testid="cluster-map"')
    expect(html).toContain('data-testid="cluster-point-T-001"')
    expect(html).toContain('data-testid="cluster-legend"')
    expect(html).toContain('cluster 0')
  })
})

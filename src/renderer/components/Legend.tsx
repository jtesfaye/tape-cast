import type { LayerKind, LegendEntry } from '../chart/overlayModel'
import { DEFAULT_LAYER_STYLE, MIN_OPACITY, useOverlayStore } from '../store/useOverlayStore'

const SECTIONS: { kind: LayerKind; title: string }[] = [
  { kind: 'line', title: 'Lines' },
  { kind: 'zone', title: 'Zones' },
  { kind: 'level', title: 'Levels' },
  { kind: 'marker', title: 'Markers' },
  { kind: 'trade', title: 'Backtest' }
]

function Row({ entry }: { entry: LegendEntry }) {
  const style = useOverlayStore((s) => s.styles[entry.key]) ?? DEFAULT_LAYER_STYLE
  const setVisible = useOverlayStore((s) => s.setVisible)
  const setOpacity = useOverlayStore((s) => s.setOpacity)
  return (
    <div className="flex items-center gap-1.5 py-px" data-testid={`legend-row-${entry.key}`}>
      <button
        onClick={() => setVisible(entry.key, !style.visible)}
        className="w-4 shrink-0 text-center text-muted hover:text-fg"
        title={style.visible ? 'Hide' : 'Show'}
        aria-label={`${style.visible ? 'Hide' : 'Show'} ${entry.label}`}
        aria-pressed={style.visible}
      >
        {style.visible ? '◉' : '○'}
      </button>
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-sm border border-border"
        style={{ background: entry.color, opacity: style.visible ? 1 : 0.3 }}
      />
      <span className={`min-w-0 flex-1 truncate ${style.visible ? 'text-fg' : 'text-muted line-through'}`} title={entry.label}>
        {entry.label}
        {entry.pane && <span className="text-muted"> · {entry.pane}</span>}
      </span>
      {entry.kind !== 'line' && <span className="shrink-0 tabular-nums text-muted">×{entry.count.toLocaleString()}</span>}
      <input
        type="range"
        min={MIN_OPACITY}
        max={1}
        step={0.05}
        value={style.opacity}
        onChange={(e) => setOpacity(entry.key, Number(e.target.value))}
        className="h-1 w-12 shrink-0 accent-accent"
        title={`Opacity ${Math.round(style.opacity * 100)}%`}
        aria-label={`Opacity of ${entry.label}`}
      />
    </div>
  )
}

/**
 * Floating object tree (top-left of the chart): one row per line, and one per zone / level / marker GROUP
 * (grouped by label prefix, with counts) with an eye toggle and an opacity slider. Purely visual: changes
 * restyle the chart objects directly, Python is not re-run.
 */
export function Legend() {
  const indicatorLegend = useOverlayStore((s) => s.legend)
  const tradeLegend = useOverlayStore((s) => s.tradeLegend)
  const legend = [...indicatorLegend, ...tradeLegend]
  const collapsed = useOverlayStore((s) => s.collapsed)
  const toggleCollapsed = useOverlayStore((s) => s.toggleCollapsed)
  if (legend.length === 0) return null
  return (
    <div
      className="absolute left-2 top-2 z-10 w-60 max-w-[40%] select-none rounded border border-border bg-panel/80 text-[11px] shadow backdrop-blur"
      data-testid="legend"
    >
      <button
        onClick={toggleCollapsed}
        className="flex w-full items-center justify-between px-2 py-1 text-left text-muted hover:text-fg"
        aria-expanded={!collapsed}
      >
        <span>Overlays ({legend.length})</span>
        <span>{collapsed ? '▸' : '▾'}</span>
      </button>
      {!collapsed && (
        <div className="max-h-[60vh] overflow-y-auto px-2 pb-1">
          {SECTIONS.map(({ kind, title }) => {
            const rows = legend.filter((e) => e.kind === kind)
            if (rows.length === 0) return null
            return (
              <div key={kind} className="mt-0.5">
                <div className="text-[10px] uppercase tracking-wide text-muted">{title}</div>
                {rows.map((e) => (
                  <Row key={e.key} entry={e} />
                ))}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

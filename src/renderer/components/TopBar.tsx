import { useState } from 'react'
import {
  DEFAULT_DATASET_LABEL,
  DEFAULT_DATASET_PATH,
  TIMEFRAMES,
  type RangePreset
} from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { datasetLabel } from '../lib/format'

const btn =
  'rounded px-2 py-1 text-xs whitespace-nowrap border border-transparent transition-colors'
const idle = 'text-muted hover:text-fg hover:bg-hover'
const active = 'bg-accent text-white'
const disabled = 'text-muted/50 cursor-not-allowed'

const PRESETS: { id: RangePreset; label: string; title: string }[] = [
  { id: 'auto', label: 'Auto', title: 'Default window for this timeframe' },
  { id: '30d', label: '30D', title: 'Last 30 days' },
  { id: '90d', label: '90D', title: 'Last 90 days' },
  { id: '1y', label: '1Y', title: 'Last year' },
  { id: 'all', label: 'All', title: 'Full history (capped to the most recent 300,000 bars)' }
]

function DatasetMenu() {
  const [open, setOpen] = useState(false)
  const path = useAppStore((s) => s.datasetPath)
  const openDataset = useAppStore((s) => s.openDataset)
  const pickAndOpen = useAppStore((s) => s.pickAndOpen)
  const label = datasetLabel(path, DEFAULT_DATASET_PATH, DEFAULT_DATASET_LABEL)
  const item = 'block w-full px-3 py-1.5 text-left text-xs hover:bg-hover'
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        title={path}
        className="flex max-w-[260px] items-center gap-1 rounded border border-border px-2 py-1 text-xs hover:bg-hover"
      >
        <span className="truncate">{label}</span>
        <span className="text-muted">▾</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-full z-30 mt-1 w-64 rounded border border-border bg-panel py-1 shadow-lg">
            <button
              className={item}
              onClick={() => {
                setOpen(false)
                void openDataset(DEFAULT_DATASET_PATH)
              }}
            >
              {DEFAULT_DATASET_LABEL}
            </button>
            <button
              className={item}
              onClick={() => {
                setOpen(false)
                void pickAndOpen('file')
              }}
            >
              Open file… (.parquet / .csv)
            </button>
            <button
              className={item}
              onClick={() => {
                setOpen(false)
                void pickAndOpen('folder')
              }}
            >
              Open folder… (Databento dir)
            </button>
          </div>
        </>
      )}
    </div>
  )
}

export function TopBar() {
  const timeframe = useAppStore((s) => s.timeframe)
  const rangePreset = useAppStore((s) => s.rangePreset)
  const theme = useAppStore((s) => s.theme)
  const setTimeframe = useAppStore((s) => s.setTimeframe)
  const setRangePreset = useAppStore((s) => s.setRangePreset)
  const toggleTheme = useAppStore((s) => s.toggleTheme)
  const toggleDrawer = useAppStore((s) => s.toggleDrawer)
  const drawerOpen = useAppStore((s) => s.drawerOpen)

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-panel px-3">
      <DatasetMenu />

      <div className="flex items-center gap-0.5" role="group" aria-label="Timeframe">
        {TIMEFRAMES.map((tf) =>
          tf === '15s' ? (
            <span key={tf} title="Source data is 1-minute; 15s unavailable">
              <button disabled className={`${btn} ${disabled}`}>
                {tf}
              </button>
            </span>
          ) : (
            <button
              key={tf}
              onClick={() => void setTimeframe(tf)}
              className={`${btn} ${tf === timeframe ? active : idle}`}
            >
              {tf}
            </button>
          )
        )}
      </div>

      <div className="flex items-center gap-0.5" role="group" aria-label="Range">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            title={p.title}
            onClick={() => void setRangePreset(p.id)}
            className={`${btn} ${p.id === rangePreset ? 'border-accent text-fg' : idle}`}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="flex-1" />

      {/* Placeholders for later phases */}
      <div
        className="flex items-center gap-1.5 whitespace-nowrap rounded border border-border px-2 py-1 text-xs text-muted"
        title="Indicator scripts arrive in Phase 2"
      >
        <span>No script</span>
        <span className="h-2 w-2 rounded-full bg-muted/60" />
        <span>Idle</span>
      </div>
      <label className="flex items-center gap-1 whitespace-nowrap text-xs text-muted/60" title="Phase 2">
        <input type="checkbox" checked readOnly disabled /> Auto-Reload
      </label>
      <button disabled className={`${btn} border-border ${disabled}`} title="Phase 2">
        Run Indicator
      </button>
      <button disabled className={`${btn} border-border ${disabled}`} title="Phase 3">
        Run Backtest
      </button>

      <button onClick={toggleTheme} className={`${btn} border-border ${idle}`} title="Toggle dark / light theme">
        {theme === 'dark' ? '☾ Dark' : '☀ Light'}
      </button>
      <button
        onClick={toggleDrawer}
        className={`${btn} border-border ${drawerOpen ? 'text-fg' : idle}`}
        title="Toggle right drawer"
      >
        Toggle Panels
      </button>
    </header>
  )
}

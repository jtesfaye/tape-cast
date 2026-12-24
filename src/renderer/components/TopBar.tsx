import { useEffect, useState } from 'react'
import {
  DEFAULT_DATASET_LABEL,
  DEFAULT_DATASET_PATH,
  TIMEFRAMES,
  type RangePreset,
  type ScriptEntry
} from '@shared/types'
import { workspace } from '../services'
import { useAppStore } from '../store/useAppStore'
import { useChatStore } from '../store/useChatStore'
import { useScriptStore } from '../store/useScriptStore'
import { useBacktestStore } from '../store/useBacktestStore'
import { datasetLabel } from '../lib/format'
import { CustomRangePicker } from './CustomRangePicker'
import { statusDotClass, statusText } from '../lib/scriptStatus'
import { backtestDotClass, backtestStatusText } from '../lib/backtestStatus'

const btn =
  'shrink-0 rounded px-1.5 py-1 text-xs whitespace-nowrap border border-transparent transition-colors'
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
    <div className="relative min-w-0 shrink">
      <button
        onClick={() => setOpen((o) => !o)}
        title={path}
        className="flex w-full min-w-0 max-w-[220px] items-center gap-1 rounded border border-border px-2 py-1 text-xs hover:bg-hover"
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

/**
 * Active script + status dot/text. Click opens the picker: every indicators/*.py of the repo, the active script
 * (if it lives elsewhere) and "Open file…" for any .py. Choosing one persists it, re-describes and re-runs.
 */
function ScriptPill() {
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<ScriptEntry[]>([])
  const path = useScriptStore((s) => s.activeScriptPath)
  const status = useScriptStore((s) => s.scriptStatus)
  const selectScript = useScriptStore((s) => s.selectScript)
  const pickScript = useScriptStore((s) => s.pickScript)
  const name = path ? (path.split(/[\\/]/).pop() ?? path) : 'No script'
  const text = statusText(status)
  const tip =
    status.kind === 'error'
      ? `${text} - see the toast / drawer\n${status.traceback.split('\n').slice(-3).join('\n')}`
      : `${path ?? 'No script'} · ${text}. Click to choose a script`

  useEffect(() => {
    if (!open) return
    let cancelled = false
    workspace
      .listScripts()
      .then((l) => !cancelled && setEntries(l))
      .catch(() => !cancelled && setEntries([]))
    return () => {
      cancelled = true
    }
  }, [open])

  const listed = entries.some((e) => e.path === path)
  const item = 'block w-full truncate px-3 py-1.5 text-left text-xs hover:bg-hover'
  return (
    <div className="relative min-w-0 shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        title={tip}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="script-pill"
        className="flex min-w-0 max-w-[230px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded border border-border px-1.5 py-1 text-xs hover:bg-hover"
      >
        <span className={`max-w-[110px] truncate xl:max-w-[150px] ${path ? 'text-fg' : 'text-muted'}`}>{name}</span>
        <span className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass(status)}`} />
        <span className={`hidden xl:inline ${status.kind === 'error' ? 'text-red-400' : 'text-muted'}`}>{text}</span>
        <span className="text-muted">▾</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full z-30 mt-1 w-64 max-w-[80vw] rounded border border-border bg-panel py-1 shadow-lg" role="menu">
            {path && !listed && (
              <button className={`${item} text-accent`} title={path} onClick={() => setOpen(false)}>
                ✓ {name}
              </button>
            )}
            {entries.map((e) => (
              <button
                key={e.path}
                role="menuitem"
                className={`${item} ${e.path === path ? 'text-accent' : ''}`}
                title={e.path}
                onClick={() => {
                  setOpen(false)
                  if (e.path !== path) void selectScript(e.path)
                }}
              >
                {e.path === path ? '✓ ' : ''}
                {e.name}
              </button>
            ))}
            {entries.length === 0 && <div className="px-3 py-1.5 text-xs text-muted">No scripts in indicators/</div>}
            <div className="my-1 border-t border-border" />
            <button
              className={item}
              onClick={() => {
                setOpen(false)
                void pickScript()
              }}
            >
              Open file… (any .py)
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function ViewSwitch() {
  const view = useAppStore((s) => s.activeView)
  const setView = useAppStore((s) => s.setActiveView)
  const badge = useAppStore((s) => s.chartBadge)
  const sessions = useChatStore((s) => s.sessions)
  const waiting = sessions.some((s) => s.status === 'awaiting-approval')
  const running = sessions.some((s) => s.status === 'running')
  const pill = waiting ? 'needs approval' : running ? 'agent running' : 'agent idle'
  return (
    <div className="flex shrink-0 items-center gap-0.5" data-testid="view-switch" role="group" aria-label="View">
      <button data-testid="view-chat" onClick={() => setView('chat')} className={`${btn} ${view === 'chat' ? active : idle}`}>
        Chat
      </button>
      <button data-testid="view-chart" onClick={() => setView('chart')} className={`${btn} relative ${view === 'chart' ? active : idle}`}>
        Chart
        {badge.count > 0 && (
          <span
            data-testid="chart-badge"
            title={badge.tooltip}
            className={`ml-1 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-[9px] text-white ${badge.error ? 'bg-red-500' : 'bg-emerald-600'}`}
          >
            {badge.count}
          </span>
        )}
      </button>
      <button data-testid="view-trade-embed" onClick={() => setView('trade-embed')} className={`${btn} ${view === 'trade-embed' ? active : idle}`}>
        Trade Embed
      </button>
      {view === 'chart' && (
        <button data-testid="agent-pill" onClick={() => setView('chat')} className={`${btn} border-border ${idle}`} title="Back to chat">
          {pill}
        </button>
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
  const toggleTerminal = useAppStore((s) => s.toggleTerminal)
  const terminalOpen = useAppStore((s) => s.terminalOpen)
  const hasScript = useScriptStore((s) => s.activeScriptPath !== null)
  const autoReload = useScriptStore((s) => s.autoReload)
  const setAutoReload = useScriptStore((s) => s.setAutoReload)
  const runNow = useScriptStore((s) => s.runNow)
  const btStatus = useBacktestStore((s) => s.status)
  const runBacktest = useBacktestStore((s) => s.run)
  const btRunning = btStatus.kind === 'running'
  const btName = useBacktestStore((s) => s.strategyPath)?.split(/[\\/]/).pop() ?? 'no strategy'

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-panel px-2">
      <ViewSwitch />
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
        <CustomRangePicker />
      </div>

      <div className="min-w-0 flex-1" />

      {/* Long labels only appear at >= 1280px (xl). */}
      <ScriptPill />
      <label
        className="flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap text-xs text-muted"
        title="Auto-Reload on Save: re-run the indicator / backtest whenever its script file changes"
      >
        <input type="checkbox" checked={autoReload} onChange={(e) => setAutoReload(e.target.checked)} />
        {/* ONE text node at every width: a flex gap between "Auto" and "-Reload" would render "Auto -Reload" */}
        <span>Auto-Reload</span>
      </label>
      <button
        disabled={!hasScript}
        onClick={() => runNow()}
        className={`${btn} border-border ${hasScript ? idle : disabled}`}
        title={hasScript ? 'Run Indicator (Cmd/Ctrl+R)' : 'Pick an indicator script first'}
      >
        <span className="hidden xl:inline">Run </span>Indicator
      </button>
      <button
        disabled={btRunning}
        onClick={() => void runBacktest()}
        data-testid="run-backtest"
        className={`${btn} border-border ${btRunning ? disabled : idle}`}
        title={
          btStatus.kind === 'error'
            ? `Backtest failed: ${btStatus.message}`
            : `Run Backtest: ${btName} · ${backtestStatusText(btStatus)} (Cmd/Ctrl+Enter)`
        }
      >
        <span className={`mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle ${backtestDotClass(btStatus)}`} />
        {btRunning ? 'Running…' : (
          <>
            <span className="hidden xl:inline">Run </span>Backtest
          </>
        )}
      </button>

      <button
        onClick={toggleTheme}
        className={`${btn} border-border ${idle}`}
        title={`Theme: ${theme}. Click to toggle dark / light`}
        aria-label="Toggle theme"
      >
        {theme === 'dark' ? '☾' : '☀'}
        <span className="hidden xl:inline"> {theme === 'dark' ? 'Dark' : 'Light'}</span>
      </button>
      <button
        data-testid="toggle-terminal"
        aria-pressed={terminalOpen}
        aria-label="Toggle terminal"
        onClick={toggleTerminal}
        className={`${btn} border-border px-2 font-mono ${terminalOpen ? 'border-accent text-fg' : idle}`}
        title="Toggle terminal (Ctrl+`)"
      >
        &gt;_
      </button>
      <button
        onClick={toggleDrawer}
        className={`${btn} border-border ${drawerOpen ? 'text-fg' : idle}`}
        title="Toggle Panels (right drawer)"
      >
        <span className="hidden xl:inline">Toggle </span>Panels
      </button>
    </header>
  )
}

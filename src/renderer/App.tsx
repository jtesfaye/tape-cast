import { TIMEFRAMES } from '@shared/types'
import { useAppStore, type DrawerTab } from './store/useAppStore'

const TABS: { id: DrawerTab; label: string }[] = [
  { id: 'script', label: 'Script & Parameters' },
  { id: 'results', label: 'Backtest Results' }
]

export function App() {
  const { drawerOpen, drawerTab, timeframe, toggleDrawer, setDrawerTab, setTimeframe } = useAppStore()

  return (
    <div className="flex h-full flex-col bg-bg text-fg">
      {/* Top control bar */}
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-panel px-3">
        <button className="rounded border border-border px-2 py-1 text-muted hover:text-fg">
          Select dataset…
        </button>
        <div className="flex gap-1">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              onClick={() => setTimeframe(tf)}
              className={`rounded px-2 py-1 ${tf === timeframe ? 'bg-accent text-white' : 'text-muted hover:text-fg'}`}
            >
              {tf}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <button className="rounded border border-border px-2 py-1 text-muted" disabled>
          Run Indicator
        </button>
        <button className="rounded border border-border px-2 py-1 text-muted" disabled>
          Run Backtest
        </button>
        <button onClick={toggleDrawer} className="rounded border border-border px-2 py-1 hover:text-white">
          Toggle Panels
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Main chart area */}
        <main className="relative min-w-0 flex-1">
          <div className="flex h-full items-center justify-center text-muted">Chart area (Phase 1.3)</div>
        </main>

        {/* Right drawer */}
        {drawerOpen && (
          <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-panel">
            <div className="flex border-b border-border">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setDrawerTab(t.id)}
                  className={`flex-1 px-2 py-2 text-xs ${
                    drawerTab === t.id ? 'border-b-2 border-accent text-white' : 'text-muted hover:text-fg'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex-1 p-3 text-muted">
              {drawerTab === 'script' ? 'No script loaded.' : 'No backtest results yet.'}
            </div>
          </aside>
        )}
      </div>
    </div>
  )
}

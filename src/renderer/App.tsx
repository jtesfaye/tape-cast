import { useEffect } from 'react'
import { useAppStore, type DrawerTab } from './store/useAppStore'
import { workspace } from './services'
import { runSmoke } from './smoke'
import { TopBar } from './components/TopBar'
import { StatusBar } from './components/StatusBar'
import { ChartView } from './components/ChartView'
import { ChartOverlays } from './components/ChartOverlays'

const TABS: { id: DrawerTab; label: string }[] = [
  { id: 'script', label: 'Script & Parameters' },
  { id: 'results', label: 'Backtest Results' }
]

function Drawer() {
  const drawerTab = useAppStore((s) => s.drawerTab)
  const setDrawerTab = useAppStore((s) => s.setDrawerTab)
  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-panel">
      <div className="flex border-b border-border">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setDrawerTab(t.id)}
            className={`flex-1 px-2 py-2 text-xs ${
              drawerTab === t.id ? 'border-b-2 border-accent text-fg' : 'text-muted hover:text-fg'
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
  )
}

export function App() {
  const theme = useAppStore((s) => s.theme)
  const drawerOpen = useAppStore((s) => s.drawerOpen)

  useEffect(() => {
    document.documentElement.classList.toggle('light', theme === 'light')
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const flags = await workspace.getRuntimeFlags()
      if (cancelled) return
      if (flags.smoke && flags.smokePass) void runSmoke(flags.smokePass)
      else void useAppStore.getState().init()
    })()
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="flex h-full flex-col bg-bg text-fg">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <main className="relative min-h-0 flex-1">
            <ChartView />
            <ChartOverlays />
          </main>
          <StatusBar />
        </div>
        {drawerOpen && <Drawer />}
      </div>
    </div>
  )
}

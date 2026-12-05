import { useEffect } from 'react'
import { useAppStore, type DrawerTab } from './store/useAppStore'
import { useScriptStore } from './store/useScriptStore'
import { useBacktestStore } from './store/useBacktestStore'
import { handleGlobalShortcut, tradeNavDelta } from './lib/shortcuts'
import { workspace } from './services'
import { runSmoke } from './smoke'
import { TopBar } from './components/TopBar'
import { StatusBar } from './components/StatusBar'
import { ChartView } from './components/ChartView'
import { ChartOverlays } from './components/ChartOverlays'
import { Legend } from './components/Legend'
import { ScriptPanel } from './components/ScriptPanel'
import { BacktestPanel } from './components/BacktestPanel'

const TABS: { id: DrawerTab; label: string }[] = [
  { id: 'script', label: 'Script & Parameters' },
  { id: 'results', label: 'Backtest Results' }
]

function Drawer() {
  const drawerTab = useAppStore((s) => s.drawerTab)
  const setDrawerTab = useAppStore((s) => s.setDrawerTab)
  return (
    <aside className="flex w-96 shrink-0 flex-col border-l border-border bg-panel" data-testid="drawer">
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
      {drawerTab === 'script' ? <ScriptPanel /> : <BacktestPanel />}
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
      else {
        // concurrently: data load + script watch/describe; the script store runs the
        // indicator as soon as bars are available (it subscribes to data loads)
        void useAppStore.getState().init()
        void useScriptStore.getState().init()
        void useBacktestStore.getState().init()
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // Cmd/Ctrl+R = Run Indicator, Cmd/Ctrl+Enter = Run Backtest (the app menu has no Reload accelerator; preventDefault is belt and braces)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      handleGlobalShortcut(e, {
        runIndicator: () => useScriptStore.getState().runNow('button'),
        runBacktest: () => void useBacktestStore.getState().run()
      })
    }
    // Up/Down in Tab B (Results) step through the trade log; the chart follows the selection
    const onNav = (e: KeyboardEvent): void => {
      const app = useAppStore.getState()
      const bt = useBacktestStore.getState()
      if (!app.drawerOpen || app.drawerTab !== 'results' || bt.subTab !== 'results' || !bt.result) return
      const d = tradeNavDelta(e)
      if (d === null) return
      e.preventDefault()
      bt.moveSelection(d)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keydown', onNav)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keydown', onNav)
    }
  }, [])

  return (
    <div className="flex h-full flex-col bg-bg text-fg">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <main className="relative min-h-0 flex-1">
            <ChartView />
            <Legend />
            <ChartOverlays />
          </main>
          <StatusBar />
        </div>
        {drawerOpen && <Drawer />}
      </div>
    </div>
  )
}

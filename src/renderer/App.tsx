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
import { SplitHandle } from './components/SplitHandle'
import { TerminalPanel } from './components/TerminalPanel'
import { useContainerSize } from './lib/containerSize'
import { DRAWER_MAX_WIDTH, DRAWER_MIN_WIDTH, clampDrawerWidth, resizeByPointer } from '@shared/layout'

const TABS: { id: DrawerTab; label: string }[] = [
  { id: 'script', label: 'Script & Parameters' },
  { id: 'results', label: 'Backtest Results' }
]

function DrawerResizeHandle() {
  const stored = useAppStore((s) => s.drawerWidth)
  const rowWidth = useContainerSize('workspace-row', 'width')
  const width = clampDrawerWidth(stored, rowWidth || undefined)
  const setDrawerWidth = useAppStore((s) => s.setDrawerWidth)
  const resetDrawerWidth = useAppStore((s) => s.resetDrawerWidth)
  return (
    <SplitHandle
      orientation="vertical"
      label="Resize side panel"
      testId="drawer-resize-handle"
      title="Drag to resize the side panel. Double-click to reset."
      value={width}
      min={DRAWER_MIN_WIDTH}
      max={DRAWER_MAX_WIDTH}
      onDrag={(start, origin, client) => {
        const room = document.querySelector('[data-testid="workspace-row"]')?.clientWidth
        setDrawerWidth(resizeByPointer(start, origin, client, (n) => clampDrawerWidth(n, room || undefined)))
      }}
      onCommit={() => setDrawerWidth(useAppStore.getState().drawerWidth, true)}
      onReset={resetDrawerWidth}
    />
  )
}

function Drawer() {
  const drawerTab = useAppStore((s) => s.drawerTab)
  const setDrawerTab = useAppStore((s) => s.setDrawerTab)
  const stored = useAppStore((s) => s.drawerWidth)
  const rowWidth = useContainerSize('workspace-row', 'width')
  const width = clampDrawerWidth(stored, rowWidth || undefined)
  return (
    <aside style={{ width }} className="flex shrink-0 flex-col bg-panel" data-testid="drawer">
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
  const terminalOpen = useAppStore((s) => s.terminalOpen)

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

  // Cmd/Ctrl+R = Run Indicator, Cmd/Ctrl+Enter = Run Backtest, Ctrl+` = terminal.
  // The app menu has no Reload accelerator; preventDefault is belt and braces.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      handleGlobalShortcut(e, {
        runIndicator: () => useScriptStore.getState().runNow('button'),
        runBacktest: () => void useBacktestStore.getState().run(),
        toggleTerminal: () => useAppStore.getState().toggleTerminal()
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
    // capture so Ctrl+` toggles the terminal even when xterm has focus
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keydown', onNav)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keydown', onNav)
    }
  }, [])

  return (
    <div className="flex h-full flex-col bg-bg text-fg">
      <TopBar />
      <div data-testid="workspace" className="flex min-h-0 flex-1 flex-col">
        <div data-testid="workspace-row" className="flex min-h-0 flex-1">
          <div className="relative flex min-w-0 flex-1 flex-col">
            <main className="relative min-h-0 flex-1">
              <ChartView />
              <Legend />
              <ChartOverlays />
            </main>
          </div>
          {drawerOpen && (
            <>
              <DrawerResizeHandle />
              <Drawer />
            </>
          )}
        </div>
        {terminalOpen && <TerminalPanel />}
      </div>
      <StatusBar />
    </div>
  )
}

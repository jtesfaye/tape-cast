import { useEffect } from 'react'
import { useAppStore } from './store/useAppStore'
import { useScriptStore } from './store/useScriptStore'
import { useBacktestStore } from './store/useBacktestStore'
import { handleGlobalShortcut, tradeNavDelta } from './lib/shortcuts'
import { workspace } from './services'
import { runSmoke } from './smoke'
import { TopBar } from './components/TopBar'
import { SessionSidebar } from './components/chat/SessionSidebar'
import { ChatPane } from './components/chat/ChatPane'
import { ChartBridge } from './components/chat/ChartBridge'
import { contextPreview } from './lib/chatContext'
import { useChatStore } from './store/useChatStore'
import { useTradeEmbedStore } from './store/useTradeEmbedStore'
import { TradeEmbedView } from './components/tradeEmbed/TradeEmbedView'
import { StatusBar } from './components/StatusBar'
import { ChartView } from './components/ChartView'
import { ChartOverlays } from './components/ChartOverlays'
import { Legend } from './components/Legend'
import { IndicatorSidebar } from './components/IndicatorSidebar'
import { BacktestView } from './components/BacktestView'
import { BacktestErrorToast, ScriptErrorToast } from './components/ScriptErrorToast'
import { TerminalPanel } from './components/TerminalPanel'

export function App() {
  const theme = useAppStore((s) => s.theme)
  const terminalOpen = useAppStore((s) => s.terminalOpen)
  const activeView = useAppStore((s) => s.activeView)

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
        void useChatStore.getState().init()
        void useTradeEmbedStore.getState().init()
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
      const chat = useChatStore.getState()
      handleGlobalShortcut(e, {
        view: useAppStore.getState().activeView,
        runIndicator: () => useScriptStore.getState().runNow('button'),
        runBacktest: () => void useBacktestStore.getState().run(),
        toggleTerminal: () => useAppStore.getState().toggleTerminal(),
        showChat: () => useAppStore.getState().setActiveView('chat'),
        showChart: () => useAppStore.getState().setActiveView('chart'),
        showBacktest: () => useAppStore.getState().setActiveView('backtest'),
        showTradeEmbed: () => useAppStore.getState().setActiveView('trade-embed'),
        cycleView: (dir) => useAppStore.getState().cycleView(dir),
        newSession: () => {
          useAppStore.getState().setActiveView('chat')
          void useChatStore.getState().create()
        },
        focusSearch: () => {
          useAppStore.getState().setActiveView('chat')
          useChatStore.getState().focusSearch()
        },
        sendChat: () => void chat.send(contextPreview(chat.chips, chat.screenshotPath).block)
      })
    }
    // Up/Down on Chart or Backtest step through the trade log; the chart follows the selection
    const onNav = (e: KeyboardEvent): void => {
      const app = useAppStore.getState()
      const bt = useBacktestStore.getState()
      if (app.activeView !== 'chart' && app.activeView !== 'backtest') return
      if (!bt.result) return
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

  const chartHidden = activeView !== 'chart'
  const backtestHidden = activeView !== 'backtest'

  return (
    <div className="flex h-full flex-col bg-bg text-fg">
      <TopBar />
      <div data-testid="workspace" className="relative flex min-h-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          <div
            data-testid="chart-layer"
            data-view-hidden={chartHidden ? '1' : '0'}
            className="absolute inset-0 flex min-h-0 w-full"
            style={chartHidden ? { visibility: 'hidden', pointerEvents: 'none' } : undefined}
          >
            <div data-testid="workspace-row" className="flex min-h-0 min-w-0 flex-1">
              <div className="relative flex min-w-0 flex-1 flex-col">
                <main className="relative min-h-0 flex-1">
                  <ChartView />
                  <Legend />
                  <ChartOverlays />
                </main>
              </div>
              <IndicatorSidebar />
            </div>
          </div>
          <div
            data-testid="backtest-layer"
            data-view-hidden={backtestHidden ? '1' : '0'}
            className="absolute inset-0 z-10 flex min-h-0 w-full bg-bg"
            style={backtestHidden ? { visibility: 'hidden', pointerEvents: 'none' } : undefined}
          >
            <BacktestView />
          </div>
          {activeView === 'chat' && (
            <div className="absolute inset-0 z-20 flex min-h-0 w-full bg-bg" data-testid="chat-view">
              <SessionSidebar />
              <ChatPane />
            </div>
          )}
          {activeView === 'trade-embed' && (
            <div className="absolute inset-0 z-20 flex min-h-0 w-full bg-bg" data-testid="trade-embed-layer">
              <TradeEmbedView />
            </div>
          )}
          {(activeView === 'chart' || activeView === 'backtest') && (
            <div className="pointer-events-none absolute bottom-3 left-3 z-30 flex flex-col items-start gap-2">
              <div className="pointer-events-auto">
                <ScriptErrorToast />
              </div>
              <div className="pointer-events-auto">
                <BacktestErrorToast />
              </div>
            </div>
          )}
        </div>
        {terminalOpen && <TerminalPanel />}
      </div>
      <ChartBridge />
      <StatusBar />
    </div>
  )
}

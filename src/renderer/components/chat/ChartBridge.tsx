import { useEffect } from 'react'
import { useAppStore } from '../../store/useAppStore'
import { useBacktestStore } from '../../store/useBacktestStore'
import { useChatStore } from '../../store/useChatStore'
import { useScriptStore } from '../../store/useScriptStore'

function sameScript(active: string | null, edited: string): boolean {
  if (!active) return false
  const a = active.replace(/\\/g, '/')
  const b = edited.replace(/\\/g, '/')
  return a === b || a.endsWith(b) || b.endsWith(a.split('/').pop() ?? a)
}

/**
 * While Chat is showing, finished indicator and backtest runs badge the Chart tab.
 * An edit the agent just made also drops a "Chart updated" notice into the transcript.
 */
export function ChartBridge() {
  const view = useAppStore((s) => s.activeView)
  useEffect(() => {
    if (view === 'chart') useAppStore.getState().clearChartBadge()
  }, [view])

  useEffect(() => {
    const offScript = useScriptStore.subscribe((state, prev) => {
      if (prev.scriptStatus.kind !== 'running') return
      if (state.scriptStatus.kind !== 'synced' && state.scriptStatus.kind !== 'error') return
      const name = state.activeScriptPath?.split(/[\\/]/).pop() ?? 'indicator'
      const error = state.scriptStatus.kind === 'error'
      const ms = state.scriptStatus.kind === 'synced' ? state.scriptStatus.ms : 0
      const tip = error ? `${name} · run failed` : `${name} · Synced ${ms} ms`
      useAppStore.getState().noteChartRun(error, tip)
      const edited = useChatStore.getState().editedPaths()
      if (!edited.some((p) => sameScript(state.activeScriptPath, p))) return
      void useChatStore.getState().noteChart(!error, error ? 'run failed · View error' : `indicator re-ran · View`, state.activeScriptPath ?? undefined)
      maybeSwitch(error)
    })
    const offBacktest = useBacktestStore.subscribe((state, prev) => {
      if (prev.status.kind !== 'running') return
      if (state.status.kind !== 'done' && state.status.kind !== 'error') return
      const name = state.strategyPath?.split(/[\\/]/).pop() ?? 'strategy'
      const error = state.status.kind === 'error'
      const ms = state.status.kind === 'done' ? state.status.ms : 0
      const tip = error ? `${name} · run failed` : `${name} · ${ms} ms`
      useAppStore.getState().noteChartRun(error, tip)
      const edited = useChatStore.getState().editedPaths()
      if (!edited.some((p) => sameScript(state.strategyPath, p))) return
      void useChatStore.getState().noteChart(!error, error ? 'run failed · View error' : 'backtest re-ran · View', state.strategyPath ?? undefined)
      maybeSwitch(error)
    })
    return () => {
      offScript()
      offBacktest()
    }
  }, [])

  return null
}

function maybeSwitch(error: boolean): void {
  const app = useAppStore.getState()
  if (error || app.afterEdit !== 'switch' || app.activeView === 'chart') return
  const chat = useChatStore.getState()
  const idle = chat.sessions.find((s) => s.id === chat.activeId)?.status === 'idle'
  const focused = document.activeElement?.id === 'composer'
  if (idle && !chat.draft && !focused) app.setActiveView('chart')
}

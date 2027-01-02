import { workspace } from '../services'
import { useAppStore } from '../store/useAppStore'
import { useBacktestStore } from '../store/useBacktestStore'
import { useScriptStore } from '../store/useScriptStore'
import { useViewerJump } from '../store/useViewerJump'

function kindOf(path: string): 'strategies' | 'indicators' {
  const norm = path.replace(/\\/g, '/')
  return /(^|\/)strategies\//.test(norm) ? 'strategies' : 'indicators'
}

/** Match a chat reference to a real script path in the repo. */
export async function resolveScriptPath(ref: string): Promise<string> {
  const norm = ref.replace(/\\/g, '/')
  const entries = await workspace.listScripts(kindOf(norm) === 'strategies' ? 'strategies' : undefined)
  const hit = entries.find((e) => {
    const p = e.path.replace(/\\/g, '/')
    return p === norm || p.endsWith(`/${norm}`) || p.endsWith(norm)
  })
  return hit?.path ?? ref
}

/** Select the indicator or strategy and show the matching workspace, optionally at a source line. */
export async function openInChart(ref: string, line: number | null = null): Promise<void> {
  const path = await resolveScriptPath(ref)
  if (kindOf(path) === 'strategies' || kindOf(ref) === 'strategies') {
    await useBacktestStore.getState().selectStrategy(path)
    useBacktestStore.getState().setSubTab('strategy')
    useAppStore.getState().setActiveView('backtest')
  } else {
    await useScriptStore.getState().selectScript(path)
    useAppStore.getState().setDrawerOpen(true)
    useAppStore.getState().setActiveView('chart')
  }
  if (line) useViewerJump.getState().jump(path, line)
}

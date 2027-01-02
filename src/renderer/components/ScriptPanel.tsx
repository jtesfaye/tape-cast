import { useEffect, useState } from 'react'
import type { ScriptEntry } from '@shared/types'
import { workspace } from '../services'
import { useScriptStore } from '../store/useScriptStore'
import { ParamsPanel } from './ParamsPanel'
import { ScriptViewer } from './ScriptViewer'

/** Indicator script picker, generated parameter controls, and the live read-only source. */
export function ScriptPanel() {
  const path = useScriptStore((s) => s.activeScriptPath)
  const selectScript = useScriptStore((s) => s.selectScript)
  const pickScript = useScriptStore((s) => s.pickScript)
  const [entries, setEntries] = useState<ScriptEntry[]>([])
  useEffect(() => {
    let cancelled = false
    workspace
      .listScripts()
      .then((l) => !cancelled && setEntries(l))
      .catch(() => !cancelled && setEntries([]))
    return () => {
      cancelled = true
    }
  }, [path])
  const listed = entries.some((e) => e.path === path)
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="script-panel">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5">
        <select
          className="min-w-0 flex-1 rounded border border-border bg-bg px-1.5 py-1 text-xs text-fg outline-none focus:border-accent"
          value={path ?? ''}
          onChange={(e) => e.target.value && void selectScript(e.target.value)}
          title={path ?? 'No script selected'}
          data-testid="script-picker"
        >
          {path && !listed && <option value={path}>{path.split(/[\\/]/).pop()}</option>}
          {!path && <option value="">No script</option>}
          {entries.map((e) => (
            <option key={e.path} value={e.path}>
              {e.name}
            </option>
          ))}
        </select>
        <button
          className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[11px] hover:bg-hover"
          onClick={() => void pickScript()}
          title="Choose any .py indicator script"
        >
          Open…
        </button>
      </div>
      <div className="shrink-0 truncate px-3 py-1 text-[11px] text-muted" title={path ?? undefined} data-testid="script-path">
        {path ?? 'No script selected'}
      </div>
      <div className="max-h-[45%] shrink-0 overflow-y-auto border-b border-border">
        <ParamsPanel />
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 px-3 pb-0.5 pt-1.5 text-[10px] uppercase tracking-wide text-muted">Source (read-only)</div>
        <ScriptViewer />
      </div>
    </div>
  )
}

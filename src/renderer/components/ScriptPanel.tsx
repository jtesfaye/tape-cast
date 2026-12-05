import { useScriptStore } from '../store/useScriptStore'
import { ParamsPanel } from './ParamsPanel'
import { ScriptViewer } from './ScriptViewer'

/** Drawer tab A: script path, generated parameter controls, and the live read-only source. */
export function ScriptPanel() {
  const path = useScriptStore((s) => s.activeScriptPath)
  const pickScript = useScriptStore((s) => s.pickScript)
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="script-panel">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5">
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted" title={path ?? undefined} data-testid="script-path">
          {path ?? 'No script selected'}
        </span>
        <button
          className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[11px] hover:bg-hover"
          onClick={() => void pickScript()}
          title="Choose any .py indicator script"
        >
          Open…
        </button>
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

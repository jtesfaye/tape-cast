import { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'
import { useScriptStore } from '../store/useScriptStore'
import { errorHeadline, formatAgentReport } from '../lib/agentReport'
import { copyText } from '../lib/clipboard'

/**
 * Non-blocking error banner (bottom-left). The chart stays fully usable and keeps showing the last good overlays
 * (dimmed). It disappears by itself on the next successful run, or can be dismissed.
 */
export function ScriptErrorToast() {
  const status = useScriptStore((s) => s.scriptStatus)
  const scriptPath = useScriptStore((s) => s.activeScriptPath)
  const overrides = useScriptStore((s) => s.paramOverrides)
  const lastParams = useScriptStore((s) => s.lastOutput?.meta.params)
  const timeframe = useAppStore((s) => s.barsTimeframe)
  const datasetPath = useAppStore((s) => s.datasetPath)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null)

  const traceback = status.kind === 'error' ? status.traceback : null
  useEffect(() => setCopied(null), [traceback])
  useEffect(() => {
    if (status.kind !== 'error') setDismissed(null) // a later identical error must show again
  }, [status.kind])
  if (status.kind !== 'error' || traceback === dismissed) return null

  const name = scriptPath ? (scriptPath.split(/[\\/]/).pop() ?? scriptPath) : 'script'
  const title = `${status.errorType === 'syntax' ? 'Syntax error' : 'Runtime error'} in ${name}`

  const copy = async () => {
    const text = formatAgentReport({
      scriptPath, timeframe, datasetPath, params: { ...(lastParams ?? {}), ...overrides }, traceback: status.traceback
    })
    setCopied((await copyText(text)) ? 'ok' : 'fail')
  }

  return (
    <div
      className="max-w-xl rounded border border-red-500/50 bg-panel/95 p-3 text-xs shadow"
      role="alert"
      data-testid="script-error-toast"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold text-red-400">{title}</div>
          <div className="truncate text-fg" title={errorHeadline(status.traceback)}>
            {errorHeadline(status.traceback)}
          </div>
        </div>
        <button className="shrink-0 text-muted hover:text-fg" onClick={() => setDismissed(traceback)} aria-label="Dismiss error">
          ✕
        </button>
      </div>
      <pre className="mt-2 max-h-48 select-text overflow-auto whitespace-pre-wrap rounded bg-bg/60 p-2 text-[11px] text-muted">
        {status.traceback.trim()}
      </pre>
      <div className="mt-2 flex items-center gap-2">
        <button className="rounded border border-border px-2 py-1 hover:bg-hover" onClick={() => void copy()}>
          Copy Traceback for Agent
        </button>
        {copied === 'ok' && <span className="text-emerald-400">Copied</span>}
        {copied === 'fail' && <span className="text-red-400">Copy failed</span>}
        <span className="ml-auto text-muted">showing the last good overlays</span>
      </div>
    </div>
  )
}

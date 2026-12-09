import { useEffect, useState } from 'react'
import type { ParamMap, Timeframe } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { useScriptStore } from '../store/useScriptStore'
import { useBacktestStore } from '../store/useBacktestStore'
import { classifyError } from '../lib/scriptStatus'
import { errorHeadline, formatAgentReport } from '../lib/agentReport'
import { EMPTY_CHIPS } from '@shared/agent'
import { lastErrorChipText, workshopContext } from '@shared/chips'
import { copyText } from '../lib/clipboard'
import { useChatStore } from '../store/useChatStore'

interface ErrorToastProps {
  testId: string
  /** 'Syntax error in x.py' */
  title: string
  traceback: string
  /** what the chart keeps showing, e.g. "the last good overlays" */
  keeps: string
  report: () => string
}

/**
 * Non-blocking error banner. The chart stays fully usable and keeps showing the last good output (dimmed). It
 * disappears by itself on the next successful run, or can be dismissed. Shared by indicators and backtests.
 */
function ErrorToast({ testId, title, traceback, keeps, report }: ErrorToastProps) {
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null)
  useEffect(() => setCopied(null), [traceback])
  if (traceback === dismissed) return null

  const copy = async () => setCopied((await copyText(report())) ? 'ok' : 'fail')

  return (
    <div className="max-w-xl rounded border border-red-500/50 bg-panel/95 p-3 text-xs shadow" role="alert" data-testid={testId}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold text-red-400">{title}</div>
          <div className="truncate text-fg" title={errorHeadline(traceback)}>
            {errorHeadline(traceback)}
          </div>
        </div>
        <button className="shrink-0 text-muted hover:text-fg" onClick={() => setDismissed(traceback)} aria-label="Dismiss error">
          ✕
        </button>
      </div>
      <pre className="mt-2 max-h-32 select-text overflow-auto whitespace-pre-wrap rounded bg-bg/60 p-2 text-[11px] text-muted">
        {traceback.trim()}
      </pre>
      <div className="mt-2 flex items-center gap-2">
        <button className="rounded border border-border px-2 py-1 hover:bg-hover" onClick={() => void copy()}>
          Copy Traceback for Agent
        </button>
        <button
          className="rounded border border-border px-2 py-1 hover:bg-hover"
          data-testid="send-to-chat"
          onClick={() =>
            void useChatStore.getState().sendText(
              'Please fix this error.',
              { ...EMPTY_CHIPS, lastError: true },
              workshopContext([lastErrorChipText(traceback)])
            )
          }
        >
          Send to Chat
        </button>
        {copied === 'ok' && <span className="text-emerald-400">Copied</span>}
        {copied === 'fail' && <span className="text-red-400">Copy failed</span>}
        <span className="ml-auto text-muted">{keeps}</span>
      </div>
    </div>
  )
}

const baseName = (p: string | null, fallback: string): string => (p ? (p.split(/[\\/]/).pop() ?? p) : fallback)

/** Indicator errors (bottom-left of the chart). */
export function ScriptErrorToast() {
  const status = useScriptStore((s) => s.scriptStatus)
  const scriptPath = useScriptStore((s) => s.activeScriptPath)
  const overrides = useScriptStore((s) => s.paramOverrides)
  const lastParams = useScriptStore((s) => s.lastOutput?.meta.params)
  const timeframe = useAppStore((s) => s.barsTimeframe)
  const datasetPath = useAppStore((s) => s.datasetPath)
  if (status.kind !== 'error') return null
  const title = `${status.errorType === 'syntax' ? 'Syntax error' : 'Runtime error'} in ${baseName(scriptPath, 'script')}`
  return (
    <ErrorToast
      testId="script-error-toast"
      title={title}
      traceback={status.traceback}
      keeps="showing the last good overlays"
      report={() =>
        formatAgentReport({ scriptPath, timeframe, datasetPath, params: { ...(lastParams ?? {}), ...overrides }, traceback: status.traceback })
      }
    />
  )
}

/** Strategy / backtest errors: same toast, same "Copy Traceback for Agent"; the last good trades stay (dimmed). */
export function BacktestErrorToast() {
  const status = useBacktestStore((s) => s.status)
  const strategyPath = useBacktestStore((s) => s.strategyPath)
  const overrides = useBacktestStore((s) => s.paramOverrides)
  const lastParams = useBacktestStore((s) => s.result?.meta?.params)
  const hasResult = useBacktestStore((s) => s.result !== null)
  const timeframe = useAppStore((s) => s.barsTimeframe) as Timeframe
  const datasetPath = useAppStore((s) => s.datasetPath)
  if (status.kind !== 'error') return null
  const kind = classifyError(status.traceback) === 'syntax' ? 'Syntax error' : 'Strategy error'
  const params: ParamMap = { ...(lastParams ?? {}), ...overrides }
  return (
    <ErrorToast
      testId="backtest-error-toast"
      title={`${kind} in ${baseName(strategyPath, 'strategy')}`}
      traceback={status.traceback}
      keeps={hasResult ? 'showing the last good trades' : 'no trades yet'}
      report={() => formatAgentReport({ scriptPath: strategyPath, timeframe, datasetPath, params, traceback: status.traceback, kind: 'strategy' })}
    />
  )
}

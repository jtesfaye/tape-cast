import { useEffect, useMemo, useRef, useState } from 'react'
import { workspace } from '../services'
import { useScriptStore } from '../store/useScriptStore'
import { highlightPython } from '../lib/pythonHighlight'
import { errorLineFor } from '../lib/errorLine'
import { errorHeadline } from '../lib/agentReport'
import { useViewerJump } from '../store/useViewerJump'

/**
 * Read-only, syntax-highlighted view of the active script. It re-reads the file whenever the watcher reports a
 * change (`scriptRevision`), so edits made in any editor / by an agent show up live. When the last run failed
 * with a line in THIS file, that line is highlighted and scrolled into view.
 */
export function SourceViewer({ path, revision, traceback, testId = 'script-viewer' }: { path: string | null; revision: number; traceback: string | null; testId?: string }) {
  const [text, setText] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const errorRow = useRef<HTMLDivElement | null>(null)
  const jumpRow = useRef<HTMLDivElement | null>(null)
  const jump = useViewerJump()
  const jumpHere = jump.path != null && path != null && (jump.path === path || jump.path.replace(/\\/g, '/').endsWith(path.replace(/\\/g, '/')) || path.replace(/\\/g, '/').endsWith(jump.path.replace(/\\/g, '/')))

  useEffect(() => {
    if (!path) {
      setText(null)
      return
    }
    let cancelled = false
    workspace
      .readScriptText(path)
      .then((t) => {
        if (cancelled) return
        setText(t)
        setLoadError(null)
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
    }
  }, [path, revision])

  const lines = useMemo(() => highlightPython(text ?? ''), [text])
  const errLine = traceback ? errorLineFor(traceback, path) : null

  useEffect(() => {
    if (errLine !== null) errorRow.current?.scrollIntoView({ block: 'center' })
    else if (jumpHere && jump.line) jumpRow.current?.scrollIntoView({ block: 'center' })
  }, [errLine, text, jumpHere, jump.line, jump.token])

  if (!path) return <div className="p-3 text-muted">No script selected.</div>
  if (loadError && text === null) return <div className="p-3 text-red-400">Could not read the script: {loadError}</div>
  if (text === null) return <div className="p-3 text-muted">Loading…</div>

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <div className="min-h-0 flex-1 overflow-auto py-1 font-mono text-[11px] leading-[1.5]">
        <div className="w-max min-w-full">
          {lines.map((toks, i) => {
            const n = i + 1
            const isErr = n === errLine
            return (
              <div
                key={i}
                ref={isErr ? errorRow : jumpHere && n === jump.line ? jumpRow : undefined}
                data-testid={isErr ? 'viewer-error-line' : undefined}
                data-line={isErr ? n : undefined}
                className={`flex ${isErr ? 'border-l-2 border-red-500 bg-red-500/20' : 'border-l-2 border-transparent'}`}
              >
                <span className="w-9 shrink-0 select-none pr-2 text-right text-muted">{n}</span>
                <span className="whitespace-pre pr-3">
                  {toks.length === 0
                    ? ' '
                    : toks.map((t, j) => (
                        <span key={j} className={t.kind === 'plain' ? undefined : `tok-${t.kind}`}>
                          {t.text}
                        </span>
                      ))}
                </span>
              </div>
            )
          })}
        </div>
      </div>
      {errLine !== null && traceback && (
        <div className="shrink-0 truncate border-t border-red-500/40 bg-red-500/10 px-2 py-1 text-[11px] text-red-400" title={errorHeadline(traceback)}>
          Line {errLine}: {errorHeadline(traceback)}
        </div>
      )}
    </div>
  )
}

/** The indicator script's source, highlighting the line of the last indicator error. */
export function ScriptViewer() {
  const path = useScriptStore((s) => s.activeScriptPath)
  const revision = useScriptStore((s) => s.scriptRevision)
  const status = useScriptStore((s) => s.scriptStatus)
  return <SourceViewer path={path} revision={revision} traceback={status.kind === 'error' ? status.traceback : null} />
}

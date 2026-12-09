import { useState } from 'react'
import type { ChatBlock } from '@shared/agent'
import { describeTool, isScriptPath, toolPath } from '@shared/diff'
import { openInChart } from '../../lib/openInChart'

type ToolBlock = Extract<ChatBlock, { type: 'tool' }>

function DiffView({ text }: { text: string }) {
  if (!text) return null
  return (
    <pre className="max-h-64 overflow-auto rounded bg-bg p-2 font-mono text-[11px] leading-4">
      {text.split('\n').map((line, i) => (
        <div key={i} className={line.startsWith('+') ? 'text-emerald-400' : line.startsWith('-') ? 'text-red-400' : 'text-muted'}>
          {line || ' '}
        </div>
      ))}
    </pre>
  )
}

export function ToolGroup({ tools, durationMs }: { tools: ToolBlock[]; durationMs?: number }) {
  const [open, setOpen] = useState(false)
  const seconds = durationMs != null ? `${Math.max(1, Math.round(durationMs / 1000))} s` : '…'
  return (
    <div className="my-1" data-testid="tool-group">
      <button className="text-xs text-muted hover:text-fg" onClick={() => setOpen((v) => !v)} data-testid="tool-summary">
        Worked for {seconds} · {tools.length} step{tools.length === 1 ? '' : 's'} {open ? '▾' : '▸'}
      </button>
      {open && (
        <div className="mt-1 space-y-1">
          {tools.map((tool) => {
            const described = describeTool(tool.name, tool.input, tool.output, tool.ok)
            const path = toolPath(tool.input)
            const failed = tool.ok === false
            return (
              <div key={tool.id} className={`rounded border px-2 py-1 text-xs ${failed ? 'border-red-500/60' : 'border-border'}`} data-testid="tool-row">
                <div className="flex items-center gap-2">
                  <span className={failed ? 'text-red-400' : 'text-fg'}>{described.summary}</span>
                  {isScriptPath(path) && (
                    <button className="text-accent hover:underline" onClick={() => void openInChart(path!)} data-testid="open-in-chart">
                      Open in Chart
                    </button>
                  )}
                </div>
                {tool.name === 'Bash' ? (
                  <div className="mt-1">
                    <div className="font-mono text-[11px] text-muted">{described.command}</div>
                    {tool.output && (
                      <pre className={`mt-1 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11px] ${failed ? 'text-red-300' : 'text-muted'}`}>
                        {tool.output}
                      </pre>
                    )}
                  </div>
                ) : (
                  described.text && <div className="mt-1"><DiffView text={described.text} /></div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ChatBlock, ChatMessage, ChipState, TranscriptItem } from '@shared/agent'
import { CLAUDE_EFFORTS, CLAUDE_MODELS } from '@shared/agent'
import { formatReset, usageBanner } from '@shared/usage'
import { MarkdownView } from './MarkdownView'
import { ToolGroup } from './ToolGroup'
import { contextPreview, currentErrorText } from '../../lib/chatContext'
import { openInChart } from '../../lib/openInChart'
import { useAppStore } from '../../store/useAppStore'
import { useChatStore } from '../../store/useChatStore'
import { workspace } from '../../services'

const CHIP_KEYS: { key: keyof ChipState; label: string }[] = [
  { key: 'chart', label: 'Chart' },
  { key: 'script', label: 'Script' },
  { key: 'lastRun', label: 'Last run' },
  { key: 'lastError', label: 'Last error' },
  { key: 'screenshot', label: 'Screenshot' }
]

function ThinkingRow({ text, durationMs }: { text: string; durationMs?: number }) {
  const [open, setOpen] = useState(false)
  const label = durationMs != null ? `Thought for ${Math.max(1, Math.round(durationMs / 1000))} s` : 'Thinking…'
  return (
    <div className="my-1 text-xs text-muted">
      <button onClick={() => setOpen((v) => !v)}>{open ? '▾' : '▸'} {label}</button>
      {open && <pre className="mt-1 whitespace-pre-wrap font-sans">{text}</pre>}
    </div>
  )
}

function ApprovalCard({ block }: { block: Extract<ChatBlock, { type: 'permission' }> }) {
  const respond = useChatStore((s) => s.respond)
  const summary = block.description || (typeof block.input === 'object' && block.input && 'command' in block.input ? String((block.input as { command: string }).command) : block.tool)
  return (
    <div
      className={`my-2 rounded border p-2 text-xs ${block.outsideWorkspace ? 'border-red-500 bg-red-500/10' : 'border-amber-500/60 bg-amber-500/10'}`}
      data-testid="approval-card"
    >
      <div className="font-semibold">{block.outsideWorkspace ? 'Outside the workspace' : 'Approval needed'} · {block.tool}</div>
      <div className="mt-1 truncate font-mono" title={summary}>{summary}</div>
      <div className="mt-2 flex gap-2">
        <button className="rounded bg-accent px-2 py-1 text-white" data-testid="approval-allow" onClick={() => void respond(block.requestId, { allow: true })}>Allow once</button>
        <button className="rounded border border-border px-2 py-1" data-testid="approval-remember" onClick={() => void respond(block.requestId, { allow: true, remember: true })}>Allow for this session</button>
        <button className="rounded border border-border px-2 py-1" data-testid="approval-deny" onClick={() => void respond(block.requestId, { allow: false })}>Deny</button>
      </div>
    </div>
  )
}

function MessageBody({ message }: { message: ChatMessage }) {
  const nodes: ReactNode[] = []
  let tools: Extract<ChatBlock, { type: 'tool' }>[] = []
  const flush = () => {
    if (!tools.length) return
    nodes.push(<ToolGroup key={tools[0].id} tools={tools} durationMs={message.durationMs} />)
    tools = []
  }
  message.blocks.forEach((block, i) => {
    if (block.type === 'tool') {
      tools.push(block)
      return
    }
    flush()
    if (block.type === 'text') nodes.push(<MarkdownView key={i} text={block.text} />)
    else if (block.type === 'thinking') nodes.push(<ThinkingRow key={i} text={block.text} durationMs={block.durationMs} />)
    else if (block.type === 'permission' && block.state === 'pending') nodes.push(<ApprovalCard key={block.requestId} block={block} />)
    else if (block.type === 'permission') nodes.push(<div key={block.requestId} className="text-[11px] text-muted">{block.state === 'allowed' ? 'Allowed' : 'Denied'} {block.tool}</div>)
  })
  flush()
  return <>{nodes}</>
}

function Bubble({ item }: { item: TranscriptItem }) {
  const cancel = useChatStore((s) => s.cancelQueued)
  if (item.role === 'notice') {
    const view = item.scriptPath ? () => void openInChart(item.scriptPath!) : undefined
    return (
      <div className="my-1 rounded border border-border bg-panel/60 px-2 py-1 text-xs text-muted" data-testid={`notice-${item.kind}`}>
        {item.text}
        {view && <button className="ml-2 text-accent" onClick={view}>View</button>}
      </div>
    )
  }
  if (item.role === 'user') {
    const tags = item.chips ? CHIP_KEYS.filter((c) => item.chips?.[c.key]).map((c) => c.label) : []
    return (
      <div className="ml-8 my-2 rounded bg-hover px-3 py-2" data-testid="user-message">
        <div className="whitespace-pre-wrap text-[13px]">{item.blocks.filter((b) => b.type === 'text').map((b) => (b.type === 'text' ? b.text : '')).join('\n')}</div>
        {tags.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{tags.map((t) => <span key={t} className="rounded bg-bg px-1 text-[10px] text-muted">{t}</span>)}</div>}
        {item.queued && (
          <button className="mt-1 text-[11px] text-muted" onClick={() => void cancel(item.id)}>Queued · cancel</button>
        )}
      </div>
    )
  }
  const cost = useAppStore.getState().showTurnCost && item.costUsd != null ? ` · $${item.costUsd.toFixed(4)}` : ''
  return (
    <div className="my-2 px-1" data-testid="assistant-message">
      <MessageBody message={item} />
      {item.durationMs != null && useAppStore.getState().showTurnCost && (
        <div className="text-[10px] text-muted">{Math.round(item.durationMs)} ms{cost}</div>
      )}
    </div>
  )
}

function Chips() {
  const chips = useChatStore((s) => s.chips)
  const setChip = useChatStore((s) => s.setChip)
  const shot = useChatStore((s) => s.screenshotPath)
  const setShot = useChatStore((s) => s.setScreenshotPath)
  const sessionId = useChatStore((s) => s.activeId)
  const [pop, setPop] = useState<keyof ChipState | null>(null)
  const error = currentErrorText()
  const seen = useRef('')
  useEffect(() => {
    if (error && error !== seen.current) {
      seen.current = error
      setChip('lastError', true)
    }
  }, [error, setChip])
  const preview = useMemo(() => contextPreview(chips, shot), [chips, shot, error])
  const capture = async () => {
    const canvas = document.querySelector('[data-testid="chart-host"] canvas') as HTMLCanvasElement | null
    if (!canvas || !sessionId) return
    let data = ''
    try {
      data = canvas.toDataURL('image/png')
    } catch {
      return
    }
    const saved = await workspace.saveAttachment(sessionId, data)
    setShot(saved.path)
    setChip('screenshot', true)
  }
  return (
    <div className="flex flex-wrap gap-1 px-2 pb-1">
      {CHIP_KEYS.map((chip) => (
        <div key={chip.key} className="relative">
          <button
            className={`rounded border px-1.5 py-0.5 text-[11px] ${chips[chip.key] ? 'border-accent text-fg' : 'border-border text-muted'}`}
            data-testid={`chip-${chip.key}`}
            onClick={() => {
              if (chip.key === 'screenshot' && !shot) {
                void capture()
                return
              }
              setChip(chip.key, !chips[chip.key])
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              setPop(pop === chip.key ? null : chip.key)
            }}
            onMouseEnter={() => setPop(chip.key)}
            onMouseLeave={() => setPop((p) => (p === chip.key ? null : p))}
          >
            {chip.label}
          </button>
          {pop === chip.key && (
            <pre className="absolute bottom-7 left-0 z-20 max-h-40 w-72 overflow-auto whitespace-pre-wrap rounded border border-border bg-panel p-2 text-[10px] text-muted shadow" data-testid={`chip-preview-${chip.key}`}>
              {preview[chip.key]}
            </pre>
          )}
        </div>
      ))}
    </div>
  )
}

export function ChatPane() {
  const messages = useChatStore((s) => s.messages)
  const sessions = useChatStore((s) => s.sessions)
  const activeId = useChatStore((s) => s.activeId)
  const draft = useChatStore((s) => s.draft)
  const setDraft = useChatStore((s) => s.setDraft)
  const send = useChatStore((s) => s.send)
  const interrupt = useChatStore((s) => s.interrupt)
  const resume = useChatStore((s) => s.resume)
  const cont = useChatStore((s) => s.continueWithSummary)
  const fresh = useChatStore((s) => s.startFresh)
  const setOptions = useChatStore((s) => s.setOptions)
  const agents = useChatStore((s) => s.agents)
  const usage = useChatStore((s) => s.usage)
  const chips = useChatStore((s) => s.chips)
  const shot = useChatStore((s) => s.screenshotPath)
  const create = useChatStore((s) => s.create)
  const autoRetry = useAppStore((s) => s.agentAutoRetry)
  const active = sessions.find((s) => s.id === activeId) ?? null
  const running = active?.status === 'running' || active?.status === 'awaiting-approval'
  const others = sessions.filter((s) => s.id !== activeId && (s.status === 'running' || s.status === 'awaiting-approval'))
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const box = useRef<HTMLTextAreaElement>(null)
  const [now, setNow] = useState(Date.now())
  const retried = useRef(false)
  useEffect(() => {
    if (!usage.resetsAt) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [usage.resetsAt])
  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [messages])
  useEffect(() => {
    if (!autoRetry || usage.errorKind !== 'usage_limit' || !usage.resetsAt || usage.resetsAt * 1000 > now) return
    if (retried.current || !draft.trim()) return
    retried.current = true
    void send(contextPreview(chips, shot).block)
  }, [autoRetry, usage.errorKind, usage.resetsAt, now, draft, chips, shot, send])
  const pending = messages.some((m) => m.role === 'assistant' && m.blocks.some((b) => b.type === 'permission' && b.state === 'pending'))
  const limited = usage.errorKind === 'usage_limit'
  const reset = usage.resetsAt ? formatReset(usage.resetsAt, now) : null
  const canRetry = !reset?.pending
  const modelOk = agents.some((a) => a.capabilities.modelPicker)
  const doSend = () => {
    if (running) return
    void send(contextPreview(chips, shot).block)
  }
  return (
    <section className="flex min-w-0 flex-1 flex-col" data-testid="chat-pane">
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-2"
        data-testid="message-list"
        onScroll={() => {
          const el = scroller.current
          if (!el) return
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
        }}
      >
        {messages.length === 0 && <div className="p-6 text-sm text-muted">Ask the agent to change an indicator or strategy. The chart updates when the file is saved.</div>}
        {messages.map((item) => <Bubble key={item.id} item={item} />)}
      </div>
      {!stick.current && (
        <button className="mx-auto mb-1 rounded-full border border-border bg-panel px-2 py-0.5 text-[11px]" onClick={() => { stick.current = true; const el = scroller.current; if (el) el.scrollTop = el.scrollHeight }}>
          Jump to latest
        </button>
      )}
      {others.length > 0 && (
        <div className="px-3 text-[11px] text-amber-300" data-testid="also-running">also running: {others.map((s) => s.title).join(', ')}</div>
      )}
      {active?.contextLost && (
        <div className="mx-3 mb-1 rounded border border-amber-500/50 bg-panel p-2 text-xs" data-testid="context-lost">
          Agent context was lost.
          <button className="ml-2 text-accent" onClick={() => void cont()}>Continue with a summary</button>
          <button className="ml-2 text-accent" onClick={() => void fresh()}>Start fresh</button>
        </div>
      )}
      {active?.status === 'interrupted' && (
        <div className="mx-3 mb-1 text-xs text-muted">
          Turn interrupted. <button className="text-accent" data-testid="resume-session" onClick={() => void resume()}>Resume</button>
        </div>
      )}
      {limited && (
        <div className="mx-3 mb-1 rounded border border-amber-500/50 bg-panel p-2 text-xs" data-testid="usage-banner">
          {usageBanner(usage.errorMessage || 'Claude usage limit reached.', usage.resetsAt, now)}
          <div className="mt-1 flex gap-2">
            <button disabled={!canRetry} className="rounded border border-border px-2 py-0.5 disabled:opacity-40" data-testid="retry-send" onClick={doSend}>Retry</button>
            {agents.length > 1 && <button className="rounded border border-border px-2 py-0.5" onClick={() => void create()}>Switch agent</button>}
          </div>
        </div>
      )}
      {usage.errorKind === 'auth' && (
        <div className="mx-3 mb-1 rounded border border-border bg-panel p-2 text-xs" data-testid="auth-banner">
          {usage.errorMessage || 'Claude is not logged in.'}
          <button
            className="ml-2 text-accent"
            onClick={() => {
              useAppStore.getState().queueTerminalInput('claude\n')
              if (!useAppStore.getState().terminalOpen) useAppStore.getState().toggleTerminal()
            }}
          >
            Open terminal and run claude
          </button>
        </div>
      )}
      {(usage.errorKind === 'cli_missing' || usage.errorKind === 'crash' || usage.errorKind === 'protocol') && (
        <div className="mx-3 mb-1 rounded border border-border bg-panel p-2 text-xs" data-testid="error-banner">
          {usage.errorMessage || 'The agent failed.'} <button className="text-accent" onClick={doSend}>Retry</button>
        </div>
      )}
      <Chips />
      <div className="border-t border-border p-2">
        {modelOk && active && (
          <div className="mb-1 flex gap-2 text-[11px] text-muted">
            <select
              value={active.model ?? ''}
              disabled={running}
              onChange={(e) => void setOptions({ model: e.target.value || null })}
              className="rounded border border-border bg-bg px-1 py-0.5"
              data-testid="model-picker"
            >
              <option value="">Default model</option>
              {CLAUDE_MODELS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <select
              value={active.effort ?? ''}
              disabled={running}
              onChange={(e) => void setOptions({ effort: e.target.value || null })}
              className="rounded border border-border bg-bg px-1 py-0.5"
            >
              <option value="">Default effort</option>
              {CLAUDE_EFFORTS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
        )}
        <div className="flex items-end gap-2">
          <textarea
            ref={box}
            id="composer"
            data-testid="composer"
            value={draft}
            rows={1}
            placeholder={running ? 'Queued until the turn finishes' : 'Message the agent'}
            onChange={(e) => {
              setDraft(e.target.value)
              e.target.style.height = 'auto'
              e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                if (pending) {
                  const card = [...messages].reverse().find((m) => m.role === 'assistant')
                  const req = card && card.role === 'assistant' ? card.blocks.find((b) => b.type === 'permission' && b.state === 'pending') : undefined
                  if (req && req.type === 'permission') void useChatStore.getState().respond(req.requestId, { allow: false })
                }
                return
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (pending && !e.metaKey && !e.ctrlKey) {
                  const card = [...messages].reverse().find((m) => m.role === 'assistant')
                  const req = card && card.role === 'assistant' ? card.blocks.find((b) => b.type === 'permission' && b.state === 'pending') : undefined
                  if (req && req.type === 'permission') void useChatStore.getState().respond(req.requestId, { allow: true })
                  return
                }
                doSend()
              }
            }}
            onPaste={(e) => {
              const file = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/'))
              if (!file || !activeId) return
              e.preventDefault()
              void file.arrayBuffer().then(async (buf) => {
                const bytes = new Uint8Array(buf)
                let binary = ''
                for (const b of bytes) binary += String.fromCharCode(b)
                const data = `data:${file.type};base64,${btoa(binary)}`
                if (!data.startsWith('data:image/png')) return
                const saved = await workspace.saveAttachment(activeId, data)
                useChatStore.getState().setScreenshotPath(saved.path)
                useChatStore.getState().setChip('screenshot', true)
              })
            }}
            className="max-h-40 min-h-[36px] flex-1 resize-none rounded border border-border bg-bg px-2 py-1.5 text-sm outline-none focus:border-accent"
          />
          {running ? (
            <button className="rounded bg-red-600 px-3 py-1.5 text-xs text-white" data-testid="stop-button" onClick={() => void interrupt()}>Stop</button>
          ) : (
            <button className="rounded bg-accent px-3 py-1.5 text-xs text-white disabled:opacity-40" data-testid="send-button" disabled={!draft.trim() || (limited && !canRetry)} onClick={doSend}>Send</button>
          )}
        </div>
      </div>
    </section>
  )
}

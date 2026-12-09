import { useEffect, useRef, useState } from 'react'
import type { ChatSession } from '@shared/agent'
import { groupSessions } from '@shared/groups'
import { usageAmber, formatReset } from '@shared/usage'
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, resizeSidebarByPointer } from '@shared/layout'
import { SplitHandle } from '../SplitHandle'
import { relativeTime } from '../../lib/relativeTime'
import { useAppStore } from '../../store/useAppStore'
import { useChatStore } from '../../store/useChatStore'

function dotClass(status: ChatSession['status']): string {
  if (status === 'running') return 'bg-emerald-400 animate-pulse'
  if (status === 'awaiting-approval') return 'bg-amber-400'
  if (status === 'error') return 'bg-red-500'
  if (status === 'interrupted') return 'bg-zinc-500'
  return 'bg-zinc-600'
}

function Row({ session, active }: { session: ChatSession; active: boolean }) {
  const select = useChatStore((s) => s.select)
  const rename = useChatStore((s) => s.rename)
  const pin = useChatStore((s) => s.pin)
  const remove = useChatStore((s) => s.remove)
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(session.title)
  const [confirm, setConfirm] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => setTitle(session.title), [session.title])
  useEffect(() => {
    if (editing) input.current?.focus()
  }, [editing])
  const commit = () => {
    setEditing(false)
    if (title.trim() && title.trim() !== session.title) void rename(session.id, title.trim())
  }
  return (
    <div
      className={`group rounded px-2 py-1.5 ${active ? 'bg-hover' : 'hover:bg-hover'}`}
      data-testid="session-row"
      data-session-id={session.id}
      onDoubleClick={() => setEditing(true)}
    >
      <div className="flex items-center gap-1.5">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass(session.status)}`} data-testid="session-dot" />
        {editing ? (
          <input
            ref={input}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit()
              if (e.key === 'Escape') setEditing(false)
            }}
            className="min-w-0 flex-1 rounded border border-border bg-bg px-1 text-xs"
          />
        ) : (
          <button className="min-w-0 flex-1 truncate text-left text-xs text-fg" onClick={() => void select(session.id)} onKeyDown={(e) => {
            if (e.key === 'F2') setEditing(true)
          }}>
            {session.title}
          </button>
        )}
        <button className="hidden text-[10px] text-muted group-hover:inline" title={session.pinned ? 'Unpin' : 'Pin'} onClick={() => void pin(session.id, !session.pinned)}>
          {session.pinned ? 'unpin' : 'pin'}
        </button>
      </div>
      <div className="mt-0.5 truncate pl-3 text-[11px] text-muted">{session.preview || 'Empty'}</div>
      <div className="flex items-center gap-2 pl-3 text-[10px] text-muted">
        <span>{relativeTime(session.updatedAt)}</span>
        {confirm ? (
          <>
            <button className="text-red-400" data-testid="confirm-delete" onClick={() => void remove(session.id)}>Delete</button>
            <button onClick={() => setConfirm(false)}>Cancel</button>
          </>
        ) : (
          <button className="hidden group-hover:inline" onClick={() => setConfirm(true)}>delete</button>
        )}
      </div>
    </div>
  )
}

function AgentSettings() {
  const open = useChatStore((s) => s.agents)
  const mode = useAppStore((s) => s.agentPermissionMode)
  const setMode = useAppStore((s) => s.setAgentPermissionMode)
  const tools = useAppStore((s) => s.agentAllowedTools)
  const setTools = useAppStore((s) => s.setAgentAllowedTools)
  const after = useAppStore((s) => s.afterEdit)
  const setAfter = useAppStore((s) => s.setAfterEdit)
  const cost = useAppStore((s) => s.showTurnCost)
  const setCost = useAppStore((s) => s.setShowTurnCost)
  const retry = useAppStore((s) => s.agentAutoRetry)
  const setRetry = useAppStore((s) => s.setAgentAutoRetry)
  const [shown, setShown] = useState(false)
  return (
    <div className="relative">
      <button className="text-[11px] text-muted hover:text-fg" onClick={() => setShown((v) => !v)} data-testid="agent-settings">
        Agent settings{open[0] ? ` · ${open[0].label}` : ''}
      </button>
      {shown && (
        <div className="absolute bottom-6 left-0 z-30 w-64 rounded border border-border bg-panel p-2 text-xs shadow-lg">
          <label className="mb-1 block text-muted">
            Permission
            <select className="mt-0.5 w-full rounded border border-border bg-bg px-1 py-1" value={mode} onChange={(e) => setMode(e.target.value as 'ask' | 'auto-edit')}>
              <option value="ask">Ask</option>
              <option value="auto-edit">Auto-edit</option>
            </select>
          </label>
          <label className="mb-1 block text-muted">
            After an edit
            <select className="mt-0.5 w-full rounded border border-border bg-bg px-1 py-1" value={after} onChange={(e) => setAfter(e.target.value as 'stay' | 'badge' | 'switch')} data-testid="after-edit">
              <option value="stay">Stay in Chat</option>
              <option value="badge">Badge only</option>
              <option value="switch">Auto-switch to Chart</option>
            </select>
          </label>
          <label className="mb-1 flex items-center gap-1">
            <input type="checkbox" checked={cost} onChange={(e) => setCost(e.target.checked)} /> Show turn cost
          </label>
          <label className="mb-1 flex items-center gap-1">
            <input type="checkbox" checked={retry} onChange={(e) => setRetry(e.target.checked)} data-testid="auto-retry" /> Auto-retry at reset
          </label>
          <label className="block text-muted">
            Allow-list
            <textarea
              className="mt-0.5 h-16 w-full rounded border border-border bg-bg p-1 font-mono text-[10px]"
              value={tools.join('\n')}
              onChange={(e) => setTools(e.target.value.split('\n').map((t) => t.trim()).filter(Boolean))}
            />
          </label>
        </div>
      )}
    </div>
  )
}

export function SessionSidebar() {
  const width = useAppStore((s) => s.sidebarWidth)
  const setWidth = useAppStore((s) => s.setSidebarWidth)
  const resetWidth = useAppStore((s) => s.resetSidebarWidth)
  const sessions = useChatStore((s) => s.sessions)
  const activeId = useChatStore((s) => s.activeId)
  const create = useChatStore((s) => s.create)
  const search = useChatStore((s) => s.search)
  const setSearch = useChatStore((s) => s.setSearch)
  const hits = useChatStore((s) => s.hits)
  const select = useChatStore((s) => s.select)
  const focus = useChatStore((s) => s.searchFocus)
  const usage = useChatStore((s) => s.usage)
  const undo = useChatStore((s) => s.undo)
  const undoDelete = useChatStore((s) => s.undoDelete)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focus) searchRef.current?.focus()
  }, [focus])
  const groups = groupSessions(sessions, Date.now())
  const resetAt = usage.resetsAt
  const resetInfo = resetAt ? formatReset(resetAt, Date.now()) : null
  const amber = usageAmber(usage.utilization)
  return (
    <>
      <aside style={{ width }} className="flex shrink-0 flex-col border-r border-border bg-panel" data-testid="session-sidebar">
        <div className="flex items-center gap-1 border-b border-border p-2">
          <button className="rounded border border-border px-2 py-1 text-xs hover:bg-hover" onClick={() => void create()} data-testid="new-session">
            + New
          </button>
          <input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search"
            data-testid="session-search"
            className="min-w-0 flex-1 rounded border border-border bg-bg px-2 py-1 text-xs outline-none focus:border-accent"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1">
          {search.trim() ? (
            hits.length === 0 ? <div className="p-2 text-xs text-muted">No matches</div> : hits.map((hit, i) => (
              <button key={`${hit.sessionId}-${i}`} className="block w-full rounded px-2 py-1 text-left hover:bg-hover" onClick={() => void select(hit.sessionId)}>
                <div className="truncate text-xs">{hit.title}</div>
                <div className="truncate text-[11px] text-muted">{hit.match}</div>
              </button>
            ))
          ) : (
            groups.map((group) => (
              <div key={group.id} className="mb-2">
                <div className="px-2 py-1 text-[10px] uppercase tracking-wide text-muted">{group.label}</div>
                {group.sessions.map((s) => <Row key={s.id} session={s} active={s.id === activeId} />)}
              </div>
            ))
          )}
        </div>
        <div className="border-t border-border p-2">
          <div className="mb-1 text-[11px] text-muted" data-testid="usage-meter">
            <div className="mb-0.5 flex justify-between">
              <span>5-hour usage</span>
              <span className={amber ? 'text-amber-400' : ''}>{usage.utilization == null ? '—' : `${Math.round(usage.utilization * 100)}%`}</span>
            </div>
            <div className="h-1 overflow-hidden rounded bg-bg">
              <div className={`h-full ${amber ? 'bg-amber-400' : 'bg-accent'}`} style={{ width: `${Math.round((usage.utilization ?? 0) * 100)}%` }} />
            </div>
            {resetInfo && <div className="mt-0.5">Resets {resetInfo.clock} {resetInfo.zoneName}</div>}
          </div>
          <AgentSettings />
          {undo && (
            <div className="mt-1 flex items-center justify-between text-[11px]" data-testid="undo-toast">
              <span>Session deleted</span>
              <button className="text-accent" onClick={() => void undoDelete()} data-testid="undo-delete">Undo</button>
            </div>
          )}
        </div>
      </aside>
      <SplitHandle
        orientation="vertical"
        label="Resize session list"
        testId="sidebar-resize-handle"
        title="Drag to resize the session list. Double-click to reset."
        value={width}
        min={SIDEBAR_MIN_WIDTH}
        max={SIDEBAR_MAX_WIDTH}
        onDrag={(start, origin, client) => setWidth(resizeSidebarByPointer(start, origin, client))}
        onCommit={() => setWidth(useAppStore.getState().sidebarWidth, true)}
        onReset={resetWidth}
      />
    </>
  )
}

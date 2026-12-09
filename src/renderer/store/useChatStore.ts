import { create } from 'zustand'
import {
  EMPTY_CHIPS,
  EMPTY_USAGE,
  UNDO_DELETE_MS,
  type AgentDetectResult,
  type AgentSync,
  type ChatAttachment,
  type ChatSession,
  type ChipState,
  type PermissionDecision,
  type SearchHit,
  type SessionList,
  type SessionOptionsPatch,
  type TranscriptItem,
  type UsageSnapshot
} from '@shared/agent'
import { editedScriptPaths } from '@shared/diff'
import { workspace } from '../services'
import { useAppStore } from './useAppStore'

interface ChatState {
  ready: boolean
  sessions: ChatSession[]
  activeId: string | null
  messages: TranscriptItem[]
  usage: UsageSnapshot
  draft: string
  search: string
  hits: SearchHit[]
  agents: AgentDetectResult[]
  chips: ChipState
  screenshotPath: string | null
  undo: { id: string } | null
  searchFocus: number
  init: () => Promise<void>
  select: (id: string) => Promise<void>
  create: () => Promise<string | null>
  rename: (id: string, title: string) => Promise<void>
  remove: (id: string) => Promise<void>
  undoDelete: () => Promise<void>
  dismissUndo: () => void
  pin: (id: string, pinned: boolean) => Promise<void>
  setSearch: (query: string) => void
  setDraft: (draft: string) => void
  setChip: (key: keyof ChipState, on: boolean) => void
  setScreenshotPath: (path: string | null) => void
  send: (contextText: string, attachments?: ChatAttachment[]) => Promise<void>
  sendText: (text: string, chips: ChipState, contextText: string) => Promise<void>
  interrupt: () => Promise<void>
  respond: (requestId: string, decision: PermissionDecision) => Promise<void>
  setOptions: (patch: SessionOptionsPatch) => Promise<void>
  resume: () => Promise<void>
  continueWithSummary: () => Promise<void>
  startFresh: () => Promise<void>
  cancelQueued: (messageId: string) => Promise<void>
  noteChart: (ok: boolean, text: string, scriptPath?: string) => Promise<void>
  focusSearch: () => void
  editedPaths: () => string[]
}

let undoTimer: ReturnType<typeof setTimeout> | null = null
let subscribed = false

function applyList(list: SessionList, currentActive: string | null): Pick<ChatState, 'sessions' | 'activeId' | 'usage'> {
  return {
    sessions: list.sessions,
    activeId: list.activeSessionId ?? currentActive,
    usage: list.usage
  }
}

export const useChatStore = create<ChatState>((set, get) => ({
  ready: false,
  sessions: [],
  activeId: null,
  messages: [],
  usage: { ...EMPTY_USAGE },
  draft: '',
  search: '',
  hits: [],
  agents: [],
  chips: { ...EMPTY_CHIPS },
  screenshotPath: null,
  undo: null,
  searchFocus: 0,

  init: async () => {
    if (get().ready) return
    if (!subscribed) {
      subscribed = true
      workspace.onAgentSync((sync: AgentSync) => {
        const state = get()
        const sessions = state.sessions.map((s) => (s.id === sync.sessionId ? sync.meta : s))
        if (!sessions.some((s) => s.id === sync.sessionId)) sessions.unshift(sync.meta)
        const patch: Partial<ChatState> = { sessions, usage: sync.usage }
        if (sync.sessionId === state.activeId) {
          patch.messages = sync.messages
          patch.chips = sync.meta.contextChips
          if (sync.usage.errorKind === 'usage_limit' && !state.draft) {
            const last = [...sync.messages].reverse().find((m) => m.role === 'user' && !m.queued)
            const text = last && last.role === 'user' ? last.blocks.filter((b) => b.type === 'text').map((b) => (b.type === 'text' ? b.text : '')).join('\n') : ''
            if (text) patch.draft = text
          }
        }
        set(patch)
      })
      workspace.onAgentSessions((list) => {
        const state = get()
        set(applyList(list, state.activeId))
      })
    }
    const [list, agents] = await Promise.all([workspace.listSessions(), workspace.detectAgents().catch(() => [])])
    set({ agents, ...applyList(list, null) })
    let id = list.activeSessionId
    if (!id) {
      const created = await workspace.createSession()
      id = created.id
    }
    const file = await workspace.loadSession(id)
    set({
      ready: true,
      activeId: file.meta.id,
      messages: file.messages,
      chips: { ...file.meta.contextChips },
      sessions: get().sessions.some((s) => s.id === file.meta.id)
        ? get().sessions.map((s) => (s.id === file.meta.id ? file.meta : s))
        : [file.meta, ...get().sessions]
    })
  },

  select: async (id) => {
    const file = await workspace.loadSession(id)
    set({ activeId: file.meta.id, messages: file.messages, chips: { ...file.meta.contextChips }, draft: '' })
  },

  create: async () => {
    const meta = await workspace.createSession()
    set({ activeId: meta.id, messages: [], chips: { ...meta.contextChips }, draft: '', screenshotPath: null })
    return meta.id
  },

  rename: async (id, title) => {
    const meta = await workspace.renameSession(id, title)
    set({ sessions: get().sessions.map((s) => (s.id === id ? meta : s)) })
  },

  remove: async (id) => {
    await workspace.deleteSession(id)
    if (undoTimer) clearTimeout(undoTimer)
    set({ undo: { id } })
    undoTimer = setTimeout(() => {
      if (get().undo?.id === id) set({ undo: null })
    }, UNDO_DELETE_MS)
    if (get().activeId === id) {
      const next = get().sessions.find((s) => s.id !== id)
      if (next) await get().select(next.id)
      else set({ activeId: null, messages: [] })
    }
  },

  undoDelete: async () => {
    const id = get().undo?.id
    if (!id) return
    if (undoTimer) clearTimeout(undoTimer)
    set({ undo: null })
    const meta = await workspace.restoreSession(id)
    if (meta) await get().select(meta.id)
  },

  dismissUndo: () => set({ undo: null }),

  pin: async (id, pinned) => {
    const meta = await workspace.pinSession(id, pinned)
    set({ sessions: get().sessions.map((s) => (s.id === id ? meta : s)) })
  },

  setSearch: (search) => {
    set({ search })
    const q = search.trim()
    if (!q) {
      set({ hits: [] })
      return
    }
    workspace
      .searchSessions(q)
      .then((hits) => {
        if (get().search.trim() === q) set({ hits })
      })
      .catch(() => set({ hits: [] }))
  },

  setDraft: (draft) => set({ draft }),

  setChip: (key, on) => set({ chips: { ...get().chips, [key]: on } }),

  setScreenshotPath: (screenshotPath) => set({ screenshotPath }),

  send: async (contextText, attachments = []) => {
    const text = get().draft
    if (!text.trim()) return
    let id = get().activeId
    if (!id) id = await get().create()
    if (!id) return
    const chips = get().chips
    const shot = get().screenshotPath
    const files = shot ? [...attachments, { path: shot, name: 'chart.png' }] : attachments
    set({ draft: '' })
    await workspace.sendMessage({ sessionId: id, text, chips, contextText, attachments: files })
  },

  sendText: async (text, chips, contextText) => {
    let id = get().activeId
    if (!id) id = await get().create()
    if (!id) return
    set({ chips, activeId: id })
    useAppStore.getState().setActiveView('chat')
    await workspace.sendMessage({ sessionId: id, text, chips, contextText, attachments: [] })
  },

  interrupt: async () => {
    const id = get().activeId
    if (id) await workspace.interruptAgent(id)
  },

  respond: async (requestId, decision) => {
    const id = get().activeId
    if (id) await workspace.respondPermission(id, requestId, decision)
  },

  setOptions: async (patch) => {
    const id = get().activeId
    if (!id) return
    const meta = await workspace.setSessionOptions(id, patch)
    set({ sessions: get().sessions.map((s) => (s.id === id ? meta : s)) })
  },

  resume: async () => {
    const id = get().activeId
    if (id) await workspace.resumeSession(id)
  },

  continueWithSummary: async () => {
    const id = get().activeId
    if (id) await workspace.continueWithSummary(id)
  },

  startFresh: async () => {
    const id = get().activeId
    if (id) await workspace.startFresh(id)
  },

  cancelQueued: async (messageId) => {
    const id = get().activeId
    if (id) await workspace.cancelQueued(id, messageId)
  },

  noteChart: async (ok, text, scriptPath) => {
    const id = get().activeId
    if (!id) return
    await workspace.noteChartRun(id, { ok, text, scriptPath })
  },

  focusSearch: () => set((s) => ({ searchFocus: s.searchFocus + 1 })),

  editedPaths: () => editedScriptPaths(get().messages)
}))

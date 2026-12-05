import { create } from 'zustand'
import {
  DEFAULT_MAX_BARS,
  type IndicatorOutputPayload,
  type ParamMap,
  type ParamSpecInfo,
  type ParamValue,
  type ScriptChangeEvent,
  type Unsubscribe
} from '@shared/types'
import { workspace } from '../services'
import { WorkspaceError } from '../services/WorkspaceService'
import { IDLE, errorStatus, type ScriptStatus } from '../lib/scriptStatus'
import { useAppStore } from './useAppStore'

export type RunReason = 'file' | 'button' | 'params' | 'data' | 'script'

export interface RunTrigger {
  reason: RunReason
  /** Date.now() when the trigger fired */
  at: number
  /** file triggers: modification time of the saved file (when the editor wrote it) */
  mtimeMs?: number
  /** file triggers: save -> detected, measured in main */
  detectLatencyMs?: number
}

export interface Timings {
  /** save -> detected (file triggers only; measured in main) */
  detectLatencyMs: number | null
  /** the runner's own `meta.total_ms` (data load + script + normalization, excludes process start) */
  runnerMs: number | null
  /** trigger (file mtime for saves, else click/param time) -> output applied in the store */
  roundTripMs: number
  /** when the triggering write happened (file mtime for saves, else the click/param time), ms since epoch */
  writeAt: number
  /** Date.now() when the output was applied in the store */
  appliedAt: number
  reason: RunReason
}

interface ScriptState {
  initialized: boolean
  activeScriptPath: string | null
  autoReload: boolean
  scriptStatus: ScriptStatus
  paramsSchema: ParamSpecInfo[]
  /** overrides of the active script */
  paramOverrides: ParamMap
  /** overrides of every script, by path (persisted) */
  allOverrides: Record<string, ParamMap>
  /** last successful output (kept while a later run fails, so the chart does not blank) */
  lastOutput: IndicatorOutputPayload | null
  timings: Timings | null
  /** bumps whenever the active script file changes on disk (or another script is selected): the viewer re-reads */
  scriptRevision: number

  init: () => Promise<void>
  dispose: () => void
  selectScript: (path: string) => Promise<void>
  pickScript: () => Promise<void>
  setAutoReload: (on: boolean) => void
  setParam: (name: string, value: ParamValue) => void
  resetParams: () => void
  runNow: (reason?: RunReason) => void
  /** resolves when no run is in flight or queued (for tests) */
  whenIdle: () => Promise<void>
}

export const PARAM_DEBOUNCE_MS = 200

// ---- run engine (module-level: one script runs at a time; extra triggers coalesce) ----
let inFlight: Promise<void> | null = null
let pending: RunTrigger | null = null
let paramTimer: ReturnType<typeof setTimeout> | null = null
let unwatch: Unsubscribe | null = null
let unsubApp: (() => void) | null = null

/** Merge a trigger into a queued one: the latest state wins, but keep a pending save's timing. */
export function mergeTriggers(old: RunTrigger, next: RunTrigger): RunTrigger {
  return {
    ...next,
    mtimeMs: next.mtimeMs ?? old.mtimeMs,
    detectLatencyMs: next.detectLatencyMs ?? old.detectLatencyMs
  }
}

function errMessage(e: unknown): string {
  if (e instanceof WorkspaceError) return e.detail ? `${e.message}\n\n${e.detail}` : e.message
  return e instanceof Error ? e.message : String(e)
}

export const useScriptStore = create<ScriptState>((set, get) => {
  function persistParams(): void {
    workspace.setSettings({ scriptParams: get().allOverrides }).catch((e) => console.error('setSettings failed', e))
  }

  /** Drop overrides the script no longer declares. Returns true if anything was removed. */
  function pruneOverrides(schema: ParamSpecInfo[]): boolean {
    const path = get().activeScriptPath
    if (!path) return false
    const names = new Set(schema.map((p) => p.name))
    const cur = get().paramOverrides
    const kept = Object.fromEntries(Object.entries(cur).filter(([k]) => names.has(k)))
    if (Object.keys(kept).length === Object.keys(cur).length) return false
    set((s) => ({ paramOverrides: kept, allOverrides: { ...s.allOverrides, [path]: kept } }))
    persistParams()
    return true
  }

  async function executeRun(trig: RunTrigger): Promise<void> {
    const state = get()
    const path = state.activeScriptPath
    const app = useAppStore.getState()
    // Need the chart's bars: if they are (re)loading, the 'data' trigger will fire when ready.
    if (!path || !app.meta || app.bars.length === 0 || app.loading) return
    const dataSeq = app.dataSeq
    const window = {
      timeframe: app.barsTimeframe,
      start: app.meta.first_time ?? undefined,
      end: app.meta.last_time ?? undefined,
      maxBars: DEFAULT_MAX_BARS
    }
    set({ scriptStatus: { kind: 'running' } })
    let payload: IndicatorOutputPayload
    try {
      payload = await workspace.runIndicator(path, app.datasetPath, state.paramOverrides, window)
    } catch (e) {
      if (e instanceof WorkspaceError && e.code === 'ABORTED') return
      if (get().activeScriptPath === path) set({ scriptStatus: errorStatus(errMessage(e)) })
      return
    }
    // Stale result (script switched or new bars arrived while running): a re-run is already queued.
    if (get().activeScriptPath !== path || useAppStore.getState().dataSeq !== dataSeq) return

    const meta = payload.meta
    if (meta.params_schema && (meta.params_schema.length > 0 || !meta.error)) {
      set({ paramsSchema: meta.params_schema })
      if (pruneOverrides(meta.params_schema) && meta.error) {
        // the failure was probably a stale override: retry once with the pruned set
        pending = pending ? mergeTriggers(pending, { reason: 'params', at: Date.now() }) : { reason: 'params', at: Date.now() }
      }
    }
    const appliedAt = Date.now()
    const writeAt = trig.mtimeMs ?? trig.at
    const roundTripMs = Math.max(0, appliedAt - writeAt)
    const timings: Timings = {
      detectLatencyMs: trig.detectLatencyMs ?? null,
      runnerMs: meta.total_ms ?? null,
      roundTripMs,
      writeAt,
      appliedAt,
      reason: trig.reason
    }
    if (meta.error) {
      set({ scriptStatus: errorStatus(meta.error), timings })
    } else {
      set({ lastOutput: payload, scriptStatus: { kind: 'synced', ms: roundTripMs }, timings })
    }
  }

  async function runLoop(first: RunTrigger): Promise<void> {
    let next: RunTrigger | null = first
    while (next) {
      pending = null
      try {
        await executeRun(next)
      } catch (e) {
        console.error('indicator run failed', e)
        set({ scriptStatus: errorStatus(errMessage(e)) })
      }
      next = pending
    }
  }

  /** Start a run, or queue one more run (with the latest state) if one is in flight. */
  function requestRun(trig: RunTrigger): void {
    if (!get().activeScriptPath) return
    if (inFlight) {
      pending = pending ? mergeTriggers(pending, trig) : trig
      return
    }
    inFlight = runLoop(trig).finally(() => {
      inFlight = null
    })
  }

  function startWatching(path: string): void {
    unwatch?.()
    unwatch = workspace.watchScript(path, (e: ScriptChangeEvent) => {
      set((s) => ({ scriptRevision: s.scriptRevision + 1 })) // the viewer re-reads the file
      if (!get().autoReload) {
        // no run will report the schema: re-describe so the params panel follows PARAMS edits
        void describe(path, true)
        return
      }
      requestRun({ reason: 'file', at: Date.now(), mtimeMs: e.mtimeMs, detectLatencyMs: e.detectLatencyMs })
    })
  }

  async function describe(path: string, clearError = false): Promise<void> {
    try {
      const d = await workspace.describeScript(path)
      if (get().activeScriptPath !== path) return
      if (d.error) {
        set({ scriptStatus: errorStatus(d.error) })
        return
      }
      set({ paramsSchema: d.params })
      pruneOverrides(d.params)
      if (clearError && get().scriptStatus.kind === 'error') set({ scriptStatus: IDLE }) // the script is importable again
    } catch (e) {
      if (get().activeScriptPath === path) set({ scriptStatus: errorStatus(errMessage(e)) })
    }
  }

  return {
    initialized: false,
    activeScriptPath: null,
    autoReload: true,
    scriptStatus: IDLE,
    paramsSchema: [],
    paramOverrides: {},
    allOverrides: {},
    lastOutput: null,
    timings: null,
    scriptRevision: 0,

    init: async () => {
      if (get().initialized) return
      set({ initialized: true })
      const s = await workspace.getSettings()
      const path = s.activeScriptPath
      set({
        activeScriptPath: path,
        autoReload: s.autoReload,
        allOverrides: s.scriptParams,
        paramOverrides: path ? (s.scriptParams[path] ?? {}) : {}
      })
      // new bars (dataset / timeframe / window change) => run on the new bars
      unsubApp?.()
      unsubApp = useAppStore.subscribe((cur, prev) => {
        if (cur.dataSeq !== prev.dataSeq && cur.dataSeq > 0) requestRun({ reason: 'data', at: Date.now() })
      })
      if (!path) return
      startWatching(path)
      await describe(path)
      const app = useAppStore.getState()
      if (app.dataSeq > 0 && !app.loading) requestRun({ reason: 'script', at: Date.now() })
    },

    dispose: () => {
      unwatch?.()
      unwatch = null
      unsubApp?.()
      unsubApp = null
      if (paramTimer) clearTimeout(paramTimer)
      paramTimer = null
      pending = null
      set({ initialized: false })
    },

    selectScript: async (path) => {
      if (paramTimer) clearTimeout(paramTimer)
      paramTimer = null
      set((s) => ({
        activeScriptPath: path,
        paramOverrides: s.allOverrides[path] ?? {},
        paramsSchema: [],
        lastOutput: null,
        timings: null,
        scriptStatus: IDLE,
        scriptRevision: s.scriptRevision + 1
      }))
      workspace.setSettings({ activeScriptPath: path }).catch((e) => console.error('setSettings failed', e))
      startWatching(path)
      requestRun({ reason: 'script', at: Date.now() })
      void describe(path)
    },

    pickScript: async () => {
      const p = await workspace.pickScript()
      if (p) await get().selectScript(p)
    },

    setAutoReload: (on) => {
      set({ autoReload: on })
      workspace.setSettings({ autoReload: on }).catch((e) => console.error('setSettings failed', e))
    },

    setParam: (name, value) => {
      const path = get().activeScriptPath
      if (!path) return
      const overrides = { ...get().paramOverrides, [name]: value }
      set((s) => ({ paramOverrides: overrides, allOverrides: { ...s.allOverrides, [path]: overrides } }))
      if (paramTimer) clearTimeout(paramTimer)
      paramTimer = setTimeout(() => {
        paramTimer = null
        persistParams()
        requestRun({ reason: 'params', at: Date.now() })
      }, PARAM_DEBOUNCE_MS)
    },

    resetParams: () => {
      const path = get().activeScriptPath
      if (!path) return
      set((s) => ({ paramOverrides: {}, allOverrides: { ...s.allOverrides, [path]: {} } }))
      persistParams()
      requestRun({ reason: 'params', at: Date.now() })
    },

    runNow: (reason = 'button') => requestRun({ reason, at: Date.now() }),

    whenIdle: async () => {
      while (inFlight) await inFlight
    }
  }
})

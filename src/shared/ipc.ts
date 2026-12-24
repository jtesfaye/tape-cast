import type {
  AgentDetectResult,
  AgentSync,
  ChatSession,
  SearchHit,
  SendMessageRequest,
  SessionFile,
  SessionList,
  SessionOptionsPatch,
  PermissionDecision,
  UsageSnapshot
} from './agent'
import type {
  AppSettings,
  BacktestResultPayload,
  CompactBar,
  DatasetInfo,
  IndicatorOutputPayload,
  LoadMeta,
  LoadOptions,
  LoadProgress,
  PickKind,
  Result,
  RunBacktestRequest,
  RunIndicatorRequest,
  ScriptEntry,
  RuntimeFlags,
  ScriptChangeEvent,
  ScriptDescription,
  Timeframe
} from './types'
import type {
  TradeEmbedConvertOptions,
  TradeEmbedDivergentPairs,
  TradeEmbedDivergentQuery,
  TradeEmbedNeighborQuery,
  TradeEmbedNeighbors,
  TradeEmbedProgress,
  TradeEmbedProjection,
  TradeEmbedProjectionQuery,
  TradeEmbedPythonStatus,
  TradeEmbedReport,
  TradeEmbedRunInfo,
  TradeEmbedWindows,
  TradeEmbedWindowsQuery
} from './tradeEmbed'

/** Which folder / watcher a script belongs to: indicators (default) or strategies. */
export type ScriptKind = 'indicators' | 'strategies'
/** Independent file watchers: the indicator script and the strategy are watched at the same time. */
export type WatchSlot = 'indicator' | 'strategy'

/** ipcRenderer.invoke channels + events. */
export const IPC = {
  loadMarketData: 'workspace:loadMarketData',
  getDatasetInfo: 'workspace:getDatasetInfo',
  getSettings: 'workspace:getSettings',
  setSettings: 'workspace:setSettings',
  pickDataset: 'workspace:pickDataset',
  getRuntime: 'workspace:getRuntime',
  smokeReport: 'workspace:smokeReport',
  watchScript: 'workspace:watchScript',
  unwatchScript: 'workspace:unwatchScript',
  runIndicator: 'workspace:runIndicator',
  describeScript: 'workspace:describeScript',
  pickScript: 'workspace:pickScript',
  readScriptText: 'workspace:readScriptText',
  listScripts: 'workspace:listScripts',
  writeClipboard: 'workspace:writeClipboard',
  runBacktest: 'workspace:runBacktest',
  tradeEmbedConvert: 'workspace:tradeEmbedConvert',
  tradeEmbedCancelConvert: 'workspace:tradeEmbedCancelConvert',
  tradeEmbedListRuns: 'workspace:tradeEmbedListRuns',
  tradeEmbedOpenRun: 'workspace:tradeEmbedOpenRun',
  tradeEmbedCloseRun: 'workspace:tradeEmbedCloseRun',
  tradeEmbedPing: 'workspace:tradeEmbedPing',
  tradeEmbedReport: 'workspace:tradeEmbedReport',
  tradeEmbedProjection: 'workspace:tradeEmbedProjection',
  tradeEmbedNeighbors: 'workspace:tradeEmbedNeighbors',
  tradeEmbedDivergentPairs: 'workspace:tradeEmbedDivergentPairs',
  tradeEmbedWindows: 'workspace:tradeEmbedWindows',
  tradeEmbedPythonStatus: 'workspace:tradeEmbedPythonStatus',
  pickTradeEmbedPython: 'workspace:pickTradeEmbedPython',
  readClipboard: 'workspace:readClipboard',
  terminalOpen: 'workspace:terminalOpen',
  terminalWrite: 'workspace:terminalWrite',
  terminalResize: 'workspace:terminalResize',
  terminalClose: 'workspace:terminalClose',
  /** main -> renderer events */
  loadProgress: 'workspace:loadProgress',
  tradeEmbedProgress: 'workspace:tradeEmbedProgress',
  scriptChanged: 'workspace:scriptChanged',
  terminalData: 'workspace:terminalData',
  terminalExit: 'workspace:terminalExit',
  detectAgents: 'agent:detect',
  listSessions: 'agent:listSessions',
  loadSession: 'agent:loadSession',
  createSession: 'agent:createSession',
  renameSession: 'agent:renameSession',
  deleteSession: 'agent:deleteSession',
  restoreSession: 'agent:restoreSession',
  pinSession: 'agent:pinSession',
  searchSessions: 'agent:searchSessions',
  sendMessage: 'agent:sendMessage',
  interruptAgent: 'agent:interrupt',
  respondPermission: 'agent:respondPermission',
  setSessionOptions: 'agent:setSessionOptions',
  resumeSession: 'agent:resume',
  continueWithSummary: 'agent:continueWithSummary',
  startFresh: 'agent:startFresh',
  cancelQueued: 'agent:cancelQueued',
  noteChartRun: 'agent:noteChartRun',
  getUsage: 'agent:getUsage',
  saveAttachment: 'agent:saveAttachment',
  openExternal: 'agent:openExternal',
  /** main -> renderer */
  agentSync: 'agent:sync',
  agentSessions: 'agent:sessions'
} as const

/** One live pty. The renderer cannot choose the executable; main always starts the login shell. */
export interface TerminalSessionInfo {
  id: string
  /** workspace root the shell was started in */
  cwd: string
  shell: string
  cols: number
  rows: number
  pid: number
}

export interface TerminalDataEvent {
  id: string
  data: string
}

export interface TerminalExitEvent {
  id: string
  exitCode: number
  signal: number | null
}

export interface RawMarketData {
  meta: LoadMeta
  bars: CompactBar[]
}

export interface SmokeEvent {
  line: string
  /** when set, main takes the screenshot and quits with this result */
  final?: { ok: boolean }
  /** smoke only: main re-saves this script atomically (temp file + rename) like an editor would */
  touchScript?: string
  /** smoke only: main overwrites this script with a syntax error (a later touchScript restores it) */
  breakScript?: string
  /** smoke only: main reads the system clipboard and prints SMOKE_CLIPBOARD_OK / SMOKE_FAIL */
  checkClipboard?: boolean
  /** smoke only: capture the window to $TMPDIR/backtest-workshop-smoke-<name>.png and print SMOKE_SCREENSHOT */
  screenshot?: string
}

/** Payload of the `scriptChanged` event. */
export interface ScriptChangeMessage extends ScriptChangeEvent {
  watchId: string
}

/** The minimal API exposed on window.workshopBridge by the preload script. */
export interface WorkshopBridge {
  loadMarketData(source: string, timeframe: Timeframe, options: LoadOptions): Promise<Result<RawMarketData>>
  getDatasetInfo(source: string): Promise<Result<DatasetInfo>>
  getSettings(): Promise<AppSettings>
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  pickDataset(kind: PickKind): Promise<string | null>
  getRuntime(): Promise<RuntimeFlags>
  smokeReport(event: SmokeEvent): Promise<void>
  onLoadProgress(cb: (p: LoadProgress) => void): () => void
  /** Watches one script at a time; starting a new watch replaces the previous. */
  watchScript(scriptPath: string, slot?: WatchSlot): Promise<Result<{ watchId: string }>>
  unwatchScript(watchId: string): Promise<void>
  onScriptChanged(cb: (m: ScriptChangeMessage) => void): () => void
  runIndicator(req: RunIndicatorRequest): Promise<Result<IndicatorOutputPayload>>
  describeScript(scriptPath: string): Promise<Result<ScriptDescription>>
  pickScript(kind?: ScriptKind): Promise<string | null>
  readScriptText(scriptPath: string): Promise<Result<string>>
  listScripts(kind?: ScriptKind): Promise<ScriptEntry[]>
  writeClipboard(text: string): Promise<void>
  readClipboard(): Promise<string>
  runBacktest(req: RunBacktestRequest): Promise<Result<BacktestResultPayload>>
  tradeEmbedConvert(backtest: unknown, options?: TradeEmbedConvertOptions): Promise<Result<TradeEmbedRunInfo>>
  tradeEmbedCancelConvert(): Promise<void>
  tradeEmbedListRuns(): Promise<TradeEmbedRunInfo[]>
  tradeEmbedOpenRun(runId: string): Promise<Result<TradeEmbedRunInfo>>
  tradeEmbedCloseRun(): Promise<void>
  tradeEmbedPing(): Promise<Result<{ pong: true }>>
  tradeEmbedReport(): Promise<Result<TradeEmbedReport>>
  tradeEmbedProjection(query?: TradeEmbedProjectionQuery): Promise<Result<TradeEmbedProjection>>
  tradeEmbedNeighbors(query: TradeEmbedNeighborQuery): Promise<Result<TradeEmbedNeighbors>>
  tradeEmbedDivergentPairs(query?: TradeEmbedDivergentQuery): Promise<Result<TradeEmbedDivergentPairs>>
  tradeEmbedWindows(query: TradeEmbedWindowsQuery): Promise<Result<TradeEmbedWindows>>
  tradeEmbedPythonStatus(): Promise<TradeEmbedPythonStatus>
  pickTradeEmbedPython(): Promise<string | null>
  onTradeEmbedProgress(cb: (p: TradeEmbedProgress) => void): () => void
  terminalOpen(cols: number, rows: number): Promise<Result<TerminalSessionInfo>>
  terminalWrite(id: string, data: string): Promise<boolean>
  terminalResize(id: string, cols: number, rows: number): Promise<boolean>
  terminalClose(id: string): Promise<boolean>
  onTerminalData(cb: (ev: TerminalDataEvent) => void): () => void
  onTerminalExit(cb: (ev: TerminalExitEvent) => void): () => void
  detectAgents(): Promise<AgentDetectResult[]>
  listSessions(): Promise<SessionList>
  loadSession(id: string): Promise<SessionFile>
  createSession(provider?: string): Promise<ChatSession>
  renameSession(id: string, title: string): Promise<ChatSession>
  deleteSession(id: string): Promise<{ trashedId: string }>
  restoreSession(id: string): Promise<ChatSession | null>
  pinSession(id: string, pinned: boolean): Promise<ChatSession>
  searchSessions(query: string): Promise<SearchHit[]>
  sendMessage(req: SendMessageRequest): Promise<void>
  interruptAgent(sessionId: string): Promise<void>
  respondPermission(sessionId: string, requestId: string, decision: PermissionDecision): Promise<void>
  setSessionOptions(sessionId: string, patch: SessionOptionsPatch): Promise<ChatSession>
  resumeSession(sessionId: string): Promise<void>
  continueWithSummary(sessionId: string): Promise<void>
  startFresh(sessionId: string): Promise<void>
  cancelQueued(sessionId: string, messageId: string): Promise<void>
  noteChartRun(sessionId: string, note: { ok: boolean; text: string; scriptPath?: string }): Promise<void>
  getUsage(): Promise<UsageSnapshot>
  saveAttachment(sessionId: string, dataUrl: string): Promise<{ path: string }>
  openExternal(url: string): Promise<boolean>
  onAgentSync(cb: (sync: AgentSync) => void): () => void
  onAgentSessions(cb: (list: SessionList) => void): () => void
}

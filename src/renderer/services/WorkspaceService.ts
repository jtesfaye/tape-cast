import type {
  AgentDetectResult,
  AgentSync,
  ChatSession,
  PermissionDecision,
  SearchHit,
  SendMessageRequest,
  SessionFile,
  SessionList,
  SessionOptionsPatch,
  UsageSnapshot
} from '@shared/agent'
import type {
  AppSettings,
  BacktestConfig,
  BacktestResultPayload,
  DatasetInfo,
  IndicatorOutputPayload,
  IndicatorWindow,
  LoadOptions,
  LoadProgress,
  MarketData,
  ParamMap,
  PickKind,
  RuntimeFlags,
  ScriptEntry,
  ScriptChangeEvent,
  ScriptDescription,
  Timeframe,
  Unsubscribe,
  WorkshopErrorCode
} from '@shared/types'
import type { ScriptKind, TerminalDataEvent, TerminalExitEvent, TerminalSessionInfo, WatchSlot } from '@shared/ipc'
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
} from '@shared/tradeEmbed'

/** Error thrown by every WorkspaceService method. */
export class WorkspaceError extends Error {
  constructor(
    public code: WorkshopErrorCode,
    message: string,
    public detail?: string
  ) {
    super(message)
    this.name = 'WorkspaceError'
  }
}

/**
 * Portable adapter layer: renderer components and stores must only use this
 * interface, never the Electron preload bridge directly. A web adapter can
 * implement the same interface later.
 */
export interface WorkspaceService {
  /** Deviation from the original spec signature: also returns load metadata. */
  loadMarketData(source: string, timeframe: Timeframe, options?: LoadOptions): Promise<MarketData>
  /**
   * Watch one script file (main process, chokidar). Only one script is watched at a
   * time: a new call replaces the previous watch. Returns an unsubscribe function.
   */
  watchScript(scriptPath: string, onChange: (e: ScriptChangeEvent) => void, slot?: WatchSlot): Unsubscribe
  /**
   * Run an indicator on the dataset with the given params. Deviation from the original
   * spec signature: `window` pins timeframe/start/end/maxBars so the script sees exactly
   * the bars the chart shows. Script errors resolve with `meta.error` set (they do not
   * reject); only runner/IPC failures throw.
   */
  runIndicator(
    scriptPath: string,
    dataPath: string,
    params: ParamMap,
    window: IndicatorWindow
  ): Promise<IndicatorOutputPayload>
  /** Parse the script's PARAMS without running it on data. */
  describeScript(scriptPath: string): Promise<ScriptDescription>
  /** Native .py file dialog; null if cancelled. */
  pickScript(kind?: ScriptKind): Promise<string | null>
  readScriptText(scriptPath: string): Promise<string>
  /** indicators/*.py of the repo (the picker's quick list) */
  listScripts(kind?: ScriptKind): Promise<ScriptEntry[]>
  /** System clipboard via the host (works even when the window is not focused, unlike navigator.clipboard). */
  copyToClipboard(text: string): Promise<void>
  readClipboard(): Promise<string>
  /**
   * Start the user's login shell (`$SHELL -l`) in the workspace root. The renderer does not choose
   * the executable. Fails with SPAWN_FAILED when node-pty is missing or the shell cannot start.
   */
  openTerminal(cols: number, rows: number): Promise<TerminalSessionInfo>
  writeTerminal(id: string, data: string): Promise<boolean>
  resizeTerminal(id: string, cols: number, rows: number): Promise<boolean>
  /** Kill the pty. Safe to call twice. */
  closeTerminal(id: string): Promise<boolean>
  onTerminalData(cb: (ev: TerminalDataEvent) => void): Unsubscribe
  onTerminalExit(cb: (ev: TerminalExitEvent) => void): Unsubscribe
  /**
   * Spec signature: run a backtest from a config JSON file on disk (relative paths inside it resolve next to the file).
   * Strategy errors resolve with `meta.error` set (they do not reject); only runner/IPC failures throw.
   */
  runBacktest(configPath: string): Promise<BacktestResultPayload>
  /** Convenience: run a backtest from an in-memory config (built from the current script / timeframe / window / params). */
  runBacktestConfig(config: BacktestConfig): Promise<BacktestResultPayload>
  /** Index a backtest with `trade_embed convert-tapecast`. Progress arrives on `onTradeEmbedProgress`. */
  tradeEmbedConvert(backtest: BacktestResultPayload, options?: TradeEmbedConvertOptions): Promise<TradeEmbedRunInfo>
  tradeEmbedCancelConvert(): Promise<void>
  tradeEmbedListRuns(): Promise<TradeEmbedRunInfo[]>
  /** Start (or switch) the persistent worker on a saved run. */
  tradeEmbedOpenRun(runId: string): Promise<TradeEmbedRunInfo>
  tradeEmbedCloseRun(): Promise<void>
  tradeEmbedPing(): Promise<{ pong: true }>
  tradeEmbedReport(): Promise<TradeEmbedReport>
  tradeEmbedProjection(query?: TradeEmbedProjectionQuery): Promise<TradeEmbedProjection>
  tradeEmbedNeighbors(query: TradeEmbedNeighborQuery): Promise<TradeEmbedNeighbors>
  tradeEmbedDivergentPairs(query?: TradeEmbedDivergentQuery): Promise<TradeEmbedDivergentPairs>
  tradeEmbedWindows(query: TradeEmbedWindowsQuery): Promise<TradeEmbedWindows>
  tradeEmbedPythonStatus(): Promise<TradeEmbedPythonStatus>
  pickTradeEmbedPython(): Promise<string | null>
  onTradeEmbedProgress(cb: (p: TradeEmbedProgress) => void): Unsubscribe
  getSettings(): Promise<AppSettings>
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  getDatasetInfo(source: string): Promise<DatasetInfo>
  pickDataset(kind: PickKind): Promise<string | null>
  /** Progress of the initial cache build (`PROGRESS x/y`). */
  onLoadProgress(cb: (p: LoadProgress) => void): Unsubscribe
  getRuntimeFlags(): Promise<RuntimeFlags>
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
  /** http(s) only. Main refuses anything else. */
  openExternal(url: string): Promise<boolean>
  onAgentSync(cb: (sync: AgentSync) => void): Unsubscribe
  onAgentSessions(cb: (list: SessionList) => void): Unsubscribe
  /** Smoke-test hook (WORKSHOP_SMOKE=1); no-op otherwise. `touchScript`: ask main to re-save that smoke script. */
  reportSmoke(
    line: string,
    final?: { ok: boolean },
    touchScript?: string,
    breakScript?: string,
    screenshot?: string,
    checkClipboard?: boolean
  ): Promise<void>
}

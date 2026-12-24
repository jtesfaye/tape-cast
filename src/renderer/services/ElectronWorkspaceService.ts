import type { WorkshopBridge } from '@shared/ipc'
import type { OHLCV, Result, Unsubscribe } from '@shared/types'
import { WorkspaceError, type WorkspaceService } from './WorkspaceService'

declare global {
  interface Window {
    workshopBridge?: WorkshopBridge
  }
}

function unwrap<T>(r: Result<T>): T {
  if (r.ok) return r.data
  throw new WorkspaceError(r.error.code, r.error.message, r.error.detail)
}

/** The only place in the renderer that touches the preload bridge. */
export class ElectronWorkspaceService implements WorkspaceService {
  private get bridge(): WorkshopBridge {
    const b = window.workshopBridge
    if (!b) throw new WorkspaceError('UNKNOWN', 'Electron bridge unavailable')
    return b
  }

  loadMarketData: WorkspaceService['loadMarketData'] = async (source, timeframe, options = {}) => {
    const raw = unwrap(await this.bridge.loadMarketData(source, timeframe, options))
    const bars: OHLCV[] = new Array(raw.bars.length)
    for (let i = 0; i < raw.bars.length; i++) {
      const b = raw.bars[i]
      bars[i] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }
    }
    return { meta: raw.meta, bars }
  }

  getDatasetInfo: WorkspaceService['getDatasetInfo'] = async (source) =>
    unwrap(await this.bridge.getDatasetInfo(source))
  getSettings: WorkspaceService['getSettings'] = async () => this.bridge.getSettings()
  setSettings: WorkspaceService['setSettings'] = async (patch) => this.bridge.setSettings(patch)
  pickDataset: WorkspaceService['pickDataset'] = async (kind) => this.bridge.pickDataset(kind)
  onLoadProgress: WorkspaceService['onLoadProgress'] = (cb) => this.bridge.onLoadProgress(cb)
  getRuntimeFlags: WorkspaceService['getRuntimeFlags'] = async () => this.bridge.getRuntime()
  reportSmoke: WorkspaceService['reportSmoke'] = async (line, final, touchScript, breakScript, screenshot, checkClipboard) =>
    this.bridge.smokeReport({ line, final, touchScript, breakScript, screenshot, checkClipboard })

  // ---- indicator scripts ----
  runIndicator: WorkspaceService['runIndicator'] = async (scriptPath, dataPath, params, window) =>
    unwrap(await this.bridge.runIndicator({ scriptPath, source: dataPath, params, ...window }))
  describeScript: WorkspaceService['describeScript'] = async (scriptPath) =>
    unwrap(await this.bridge.describeScript(scriptPath))
  pickScript: WorkspaceService['pickScript'] = async (kind) => this.bridge.pickScript(kind)
  listScripts: WorkspaceService['listScripts'] = async (kind) => this.bridge.listScripts(kind)
  copyToClipboard: WorkspaceService['copyToClipboard'] = async (text) => this.bridge.writeClipboard(text)
  readClipboard: WorkspaceService['readClipboard'] = async () => this.bridge.readClipboard()
  openTerminal: WorkspaceService['openTerminal'] = async (cols, rows) => unwrap(await this.bridge.terminalOpen(cols, rows))
  writeTerminal: WorkspaceService['writeTerminal'] = async (id, data) => this.bridge.terminalWrite(id, data)
  resizeTerminal: WorkspaceService['resizeTerminal'] = async (id, cols, rows) => this.bridge.terminalResize(id, cols, rows)
  closeTerminal: WorkspaceService['closeTerminal'] = async (id) => this.bridge.terminalClose(id)
  onTerminalData: WorkspaceService['onTerminalData'] = (cb) => this.bridge.onTerminalData(cb)
  onTerminalExit: WorkspaceService['onTerminalExit'] = (cb) => this.bridge.onTerminalExit(cb)
  readScriptText: WorkspaceService['readScriptText'] = async (scriptPath) =>
    unwrap(await this.bridge.readScriptText(scriptPath))

  watchScript: WorkspaceService['watchScript'] = (scriptPath, onChange, slot) => {
    const bridge = this.bridge
    let watchId: string | null = null
    let cancelled = false
    // listen before the watch is registered so no event can be missed
    const off = bridge.onScriptChanged((m) => {
      if (m.watchId === watchId && !cancelled) {
        const { watchId: _id, ...event } = m
        onChange(event)
      }
    })
    bridge
      .watchScript(scriptPath, slot)
      .then((r) => {
        if (!r.ok) return console.error('watchScript failed:', r.error.message)
        if (cancelled) void bridge.unwatchScript(r.data.watchId)
        else watchId = r.data.watchId
      })
      .catch((e) => console.error('watchScript failed:', e))
    const unsubscribe: Unsubscribe = () => {
      if (cancelled) return
      cancelled = true
      off()
      if (watchId) void bridge.unwatchScript(watchId)
    }
    return unsubscribe
  }

  runBacktest: WorkspaceService['runBacktest'] = async (configPath) =>
    unwrap(await this.bridge.runBacktest({ configPath }))
  runBacktestConfig: WorkspaceService['runBacktestConfig'] = async (config) =>
    unwrap(await this.bridge.runBacktest({ config }))

  tradeEmbedConvert: WorkspaceService['tradeEmbedConvert'] = async (backtest, options) =>
    unwrap(await this.bridge.tradeEmbedConvert(backtest, options))
  tradeEmbedCancelConvert: WorkspaceService['tradeEmbedCancelConvert'] = async () => this.bridge.tradeEmbedCancelConvert()
  tradeEmbedListRuns: WorkspaceService['tradeEmbedListRuns'] = async () => this.bridge.tradeEmbedListRuns()
  tradeEmbedOpenRun: WorkspaceService['tradeEmbedOpenRun'] = async (runId) =>
    unwrap(await this.bridge.tradeEmbedOpenRun(runId))
  tradeEmbedCloseRun: WorkspaceService['tradeEmbedCloseRun'] = async () => this.bridge.tradeEmbedCloseRun()
  tradeEmbedPing: WorkspaceService['tradeEmbedPing'] = async () => unwrap(await this.bridge.tradeEmbedPing())
  tradeEmbedReport: WorkspaceService['tradeEmbedReport'] = async () => unwrap(await this.bridge.tradeEmbedReport())
  tradeEmbedProjection: WorkspaceService['tradeEmbedProjection'] = async (query) =>
    unwrap(await this.bridge.tradeEmbedProjection(query))
  tradeEmbedNeighbors: WorkspaceService['tradeEmbedNeighbors'] = async (query) =>
    unwrap(await this.bridge.tradeEmbedNeighbors(query))
  tradeEmbedDivergentPairs: WorkspaceService['tradeEmbedDivergentPairs'] = async (query) =>
    unwrap(await this.bridge.tradeEmbedDivergentPairs(query))
  tradeEmbedWindows: WorkspaceService['tradeEmbedWindows'] = async (query) =>
    unwrap(await this.bridge.tradeEmbedWindows(query))
  tradeEmbedPythonStatus: WorkspaceService['tradeEmbedPythonStatus'] = async () => this.bridge.tradeEmbedPythonStatus()
  pickTradeEmbedPython: WorkspaceService['pickTradeEmbedPython'] = async () => this.bridge.pickTradeEmbedPython()
  onTradeEmbedProgress: WorkspaceService['onTradeEmbedProgress'] = (cb) => this.bridge.onTradeEmbedProgress(cb)

  detectAgents: WorkspaceService['detectAgents'] = async () => this.bridge.detectAgents()
  listSessions: WorkspaceService['listSessions'] = async () => this.bridge.listSessions()
  loadSession: WorkspaceService['loadSession'] = async (id) => this.bridge.loadSession(id)
  createSession: WorkspaceService['createSession'] = async (provider) => this.bridge.createSession(provider)
  renameSession: WorkspaceService['renameSession'] = async (id, title) => this.bridge.renameSession(id, title)
  deleteSession: WorkspaceService['deleteSession'] = async (id) => this.bridge.deleteSession(id)
  restoreSession: WorkspaceService['restoreSession'] = async (id) => this.bridge.restoreSession(id)
  pinSession: WorkspaceService['pinSession'] = async (id, pinned) => this.bridge.pinSession(id, pinned)
  searchSessions: WorkspaceService['searchSessions'] = async (query) => this.bridge.searchSessions(query)
  sendMessage: WorkspaceService['sendMessage'] = async (req) => this.bridge.sendMessage(req)
  interruptAgent: WorkspaceService['interruptAgent'] = async (id) => this.bridge.interruptAgent(id)
  respondPermission: WorkspaceService['respondPermission'] = async (id, requestId, decision) =>
    this.bridge.respondPermission(id, requestId, decision)
  setSessionOptions: WorkspaceService['setSessionOptions'] = async (id, patch) => this.bridge.setSessionOptions(id, patch)
  resumeSession: WorkspaceService['resumeSession'] = async (id) => this.bridge.resumeSession(id)
  continueWithSummary: WorkspaceService['continueWithSummary'] = async (id) => this.bridge.continueWithSummary(id)
  startFresh: WorkspaceService['startFresh'] = async (id) => this.bridge.startFresh(id)
  cancelQueued: WorkspaceService['cancelQueued'] = async (id, messageId) => this.bridge.cancelQueued(id, messageId)
  noteChartRun: WorkspaceService['noteChartRun'] = async (id, note) => this.bridge.noteChartRun(id, note)
  getUsage: WorkspaceService['getUsage'] = async () => this.bridge.getUsage()
  saveAttachment: WorkspaceService['saveAttachment'] = async (id, dataUrl) => this.bridge.saveAttachment(id, dataUrl)
  openExternal: WorkspaceService['openExternal'] = async (url) => this.bridge.openExternal(url)
  onAgentSync: WorkspaceService['onAgentSync'] = (cb) => this.bridge.onAgentSync(cb)
  onAgentSessions: WorkspaceService['onAgentSessions'] = (cb) => this.bridge.onAgentSessions(cb)
}

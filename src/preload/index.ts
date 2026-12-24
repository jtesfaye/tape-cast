import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type ScriptChangeMessage, type TerminalDataEvent, type TerminalExitEvent, type WorkshopBridge } from '../shared/ipc'
import type { AgentSync, SessionList } from '../shared/agent'
import type { LoadProgress } from '../shared/types'
import type { TradeEmbedProgress } from '../shared/tradeEmbed'

const bridge: WorkshopBridge = {
  loadMarketData: (source, timeframe, options) =>
    ipcRenderer.invoke(IPC.loadMarketData, source, timeframe, options),
  getDatasetInfo: (source) => ipcRenderer.invoke(IPC.getDatasetInfo, source),
  getSettings: () => ipcRenderer.invoke(IPC.getSettings),
  setSettings: (patch) => ipcRenderer.invoke(IPC.setSettings, patch),
  pickDataset: (kind) => ipcRenderer.invoke(IPC.pickDataset, kind),
  getRuntime: () => ipcRenderer.invoke(IPC.getRuntime),
  smokeReport: (event) => ipcRenderer.invoke(IPC.smokeReport, event),
  onLoadProgress: (cb) => {
    const listener = (_e: unknown, p: LoadProgress): void => cb(p)
    ipcRenderer.on(IPC.loadProgress, listener)
    return () => ipcRenderer.removeListener(IPC.loadProgress, listener)
  },
  watchScript: (scriptPath, slot) => ipcRenderer.invoke(IPC.watchScript, scriptPath, slot),
  unwatchScript: (watchId) => ipcRenderer.invoke(IPC.unwatchScript, watchId),
  onScriptChanged: (cb) => {
    const listener = (_e: unknown, m: ScriptChangeMessage): void => cb(m)
    ipcRenderer.on(IPC.scriptChanged, listener)
    return () => ipcRenderer.removeListener(IPC.scriptChanged, listener)
  },
  runIndicator: (req) => ipcRenderer.invoke(IPC.runIndicator, req),
  describeScript: (scriptPath) => ipcRenderer.invoke(IPC.describeScript, scriptPath),
  pickScript: (kind) => ipcRenderer.invoke(IPC.pickScript, kind),
  readScriptText: (scriptPath) => ipcRenderer.invoke(IPC.readScriptText, scriptPath),
  listScripts: (kind) => ipcRenderer.invoke(IPC.listScripts, kind),
  writeClipboard: (text) => ipcRenderer.invoke(IPC.writeClipboard, text),
  readClipboard: () => ipcRenderer.invoke(IPC.readClipboard),
  runBacktest: (req) => ipcRenderer.invoke(IPC.runBacktest, req),
  tradeEmbedConvert: (backtest, options) => ipcRenderer.invoke(IPC.tradeEmbedConvert, backtest, options),
  tradeEmbedCancelConvert: () => ipcRenderer.invoke(IPC.tradeEmbedCancelConvert),
  tradeEmbedListRuns: () => ipcRenderer.invoke(IPC.tradeEmbedListRuns),
  tradeEmbedOpenRun: (runId) => ipcRenderer.invoke(IPC.tradeEmbedOpenRun, runId),
  tradeEmbedCloseRun: () => ipcRenderer.invoke(IPC.tradeEmbedCloseRun),
  tradeEmbedPing: () => ipcRenderer.invoke(IPC.tradeEmbedPing),
  tradeEmbedReport: () => ipcRenderer.invoke(IPC.tradeEmbedReport),
  tradeEmbedProjection: (query) => ipcRenderer.invoke(IPC.tradeEmbedProjection, query),
  tradeEmbedNeighbors: (query) => ipcRenderer.invoke(IPC.tradeEmbedNeighbors, query),
  tradeEmbedDivergentPairs: (query) => ipcRenderer.invoke(IPC.tradeEmbedDivergentPairs, query),
  tradeEmbedWindows: (query) => ipcRenderer.invoke(IPC.tradeEmbedWindows, query),
  tradeEmbedPythonStatus: () => ipcRenderer.invoke(IPC.tradeEmbedPythonStatus),
  pickTradeEmbedPython: () => ipcRenderer.invoke(IPC.pickTradeEmbedPython),
  onTradeEmbedProgress: (cb) => {
    const listener = (_e: unknown, p: TradeEmbedProgress): void => cb(p)
    ipcRenderer.on(IPC.tradeEmbedProgress, listener)
    return () => ipcRenderer.removeListener(IPC.tradeEmbedProgress, listener)
  },
  terminalOpen: (cols, rows) => ipcRenderer.invoke(IPC.terminalOpen, cols, rows),
  terminalWrite: (id, data) => ipcRenderer.invoke(IPC.terminalWrite, id, data),
  terminalResize: (id, cols, rows) => ipcRenderer.invoke(IPC.terminalResize, id, cols, rows),
  terminalClose: (id) => ipcRenderer.invoke(IPC.terminalClose, id),
  onTerminalData: (cb) => {
    const listener = (_e: unknown, ev: TerminalDataEvent): void => cb(ev)
    ipcRenderer.on(IPC.terminalData, listener)
    return () => ipcRenderer.removeListener(IPC.terminalData, listener)
  },
  onTerminalExit: (cb) => {
    const listener = (_e: unknown, ev: TerminalExitEvent): void => cb(ev)
    ipcRenderer.on(IPC.terminalExit, listener)
    return () => ipcRenderer.removeListener(IPC.terminalExit, listener)
  },
  detectAgents: () => ipcRenderer.invoke(IPC.detectAgents),
  listSessions: () => ipcRenderer.invoke(IPC.listSessions),
  loadSession: (id) => ipcRenderer.invoke(IPC.loadSession, id),
  createSession: (provider) => ipcRenderer.invoke(IPC.createSession, provider),
  renameSession: (id, title) => ipcRenderer.invoke(IPC.renameSession, id, title),
  deleteSession: (id) => ipcRenderer.invoke(IPC.deleteSession, id),
  restoreSession: (id) => ipcRenderer.invoke(IPC.restoreSession, id),
  pinSession: (id, pinned) => ipcRenderer.invoke(IPC.pinSession, id, pinned),
  searchSessions: (query) => ipcRenderer.invoke(IPC.searchSessions, query),
  sendMessage: (req) => ipcRenderer.invoke(IPC.sendMessage, req),
  interruptAgent: (sessionId) => ipcRenderer.invoke(IPC.interruptAgent, sessionId),
  respondPermission: (sessionId, requestId, decision) =>
    ipcRenderer.invoke(IPC.respondPermission, sessionId, requestId, decision),
  setSessionOptions: (sessionId, patch) => ipcRenderer.invoke(IPC.setSessionOptions, sessionId, patch),
  resumeSession: (sessionId) => ipcRenderer.invoke(IPC.resumeSession, sessionId),
  continueWithSummary: (sessionId) => ipcRenderer.invoke(IPC.continueWithSummary, sessionId),
  startFresh: (sessionId) => ipcRenderer.invoke(IPC.startFresh, sessionId),
  cancelQueued: (sessionId, messageId) => ipcRenderer.invoke(IPC.cancelQueued, sessionId, messageId),
  noteChartRun: (sessionId, note) => ipcRenderer.invoke(IPC.noteChartRun, sessionId, note),
  getUsage: () => ipcRenderer.invoke(IPC.getUsage),
  saveAttachment: (sessionId, dataUrl) => ipcRenderer.invoke(IPC.saveAttachment, sessionId, dataUrl),
  openExternal: (url) => ipcRenderer.invoke(IPC.openExternal, url),
  onAgentSync: (cb) => {
    const listener = (_e: unknown, sync: AgentSync): void => cb(sync)
    ipcRenderer.on(IPC.agentSync, listener)
    return () => ipcRenderer.removeListener(IPC.agentSync, listener)
  },
  onAgentSessions: (cb) => {
    const listener = (_e: unknown, list: SessionList): void => cb(list)
    ipcRenderer.on(IPC.agentSessions, listener)
    return () => ipcRenderer.removeListener(IPC.agentSessions, listener)
  }
}

contextBridge.exposeInMainWorld('workshopBridge', bridge)

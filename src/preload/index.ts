import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type ScriptChangeMessage, type TerminalDataEvent, type TerminalExitEvent, type WorkshopBridge } from '../shared/ipc'
import type { LoadProgress } from '../shared/types'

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
  }
}

contextBridge.exposeInMainWorld('workshopBridge', bridge)

import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type ScriptChangeMessage, type WorkshopBridge } from '../shared/ipc'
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
  watchScript: (scriptPath) => ipcRenderer.invoke(IPC.watchScript, scriptPath),
  unwatchScript: (watchId) => ipcRenderer.invoke(IPC.unwatchScript, watchId),
  onScriptChanged: (cb) => {
    const listener = (_e: unknown, m: ScriptChangeMessage): void => cb(m)
    ipcRenderer.on(IPC.scriptChanged, listener)
    return () => ipcRenderer.removeListener(IPC.scriptChanged, listener)
  },
  runIndicator: (req) => ipcRenderer.invoke(IPC.runIndicator, req),
  describeScript: (scriptPath) => ipcRenderer.invoke(IPC.describeScript, scriptPath),
  pickScript: () => ipcRenderer.invoke(IPC.pickScript),
  readScriptText: (scriptPath) => ipcRenderer.invoke(IPC.readScriptText, scriptPath),
  listScripts: () => ipcRenderer.invoke(IPC.listScripts),
  writeClipboard: (text) => ipcRenderer.invoke(IPC.writeClipboard, text),
  runBacktest: (req) => ipcRenderer.invoke(IPC.runBacktest, req)
}

contextBridge.exposeInMainWorld('workshopBridge', bridge)

import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type WorkshopBridge } from '../shared/ipc'

const bridge: WorkshopBridge = {
  loadMarketData: (filePath, timeframe) => ipcRenderer.invoke(IPC.loadMarketData, filePath, timeframe),
  runIndicator: (scriptPath, dataPath, params) =>
    ipcRenderer.invoke(IPC.runIndicator, scriptPath, dataPath, params),
  runBacktest: (configPath) => ipcRenderer.invoke(IPC.runBacktest, configPath),
  getSettings: () => ipcRenderer.invoke(IPC.getSettings),
  setSettings: (patch) => ipcRenderer.invoke(IPC.setSettings, patch),
  getDatasetInfo: (path) => ipcRenderer.invoke(IPC.getDatasetInfo, path),
  pickDataset: () => ipcRenderer.invoke(IPC.pickDataset),
  watchScript: (scriptPath) => ipcRenderer.invoke(IPC.watchScript, scriptPath),
  unwatchScript: (watchId) => ipcRenderer.invoke(IPC.unwatchScript, watchId),
  onScriptChanged: (cb) => {
    const listener = (_e: unknown, watchId: string): void => cb(watchId)
    ipcRenderer.on(IPC.scriptChanged, listener)
    return () => ipcRenderer.removeListener(IPC.scriptChanged, listener)
  }
}

contextBridge.exposeInMainWorld('workshopBridge', bridge)

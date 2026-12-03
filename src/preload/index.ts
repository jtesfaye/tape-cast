import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type WorkshopBridge } from '../shared/ipc'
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
  }
}

contextBridge.exposeInMainWorld('workshopBridge', bridge)

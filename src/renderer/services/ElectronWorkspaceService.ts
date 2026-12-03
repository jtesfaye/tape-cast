import type { WorkshopBridge } from '@shared/ipc'
import type { Unsubscribe } from '@shared/types'
import type { WorkspaceService } from './WorkspaceService'

declare global {
  interface Window {
    workshopBridge?: WorkshopBridge
  }
}

/** The only place in the renderer that touches the preload bridge. */
export class ElectronWorkspaceService implements WorkspaceService {
  private get bridge(): WorkshopBridge {
    const b = window.workshopBridge
    if (!b) throw new Error('Electron bridge unavailable')
    return b
  }

  loadMarketData: WorkspaceService['loadMarketData'] = (p, tf) => this.bridge.loadMarketData(p, tf)
  runIndicator: WorkspaceService['runIndicator'] = (s, d, params) => this.bridge.runIndicator(s, d, params)
  runBacktest: WorkspaceService['runBacktest'] = (c) => this.bridge.runBacktest(c)
  getSettings: WorkspaceService['getSettings'] = () => this.bridge.getSettings()
  setSettings: WorkspaceService['setSettings'] = (patch) => this.bridge.setSettings(patch)
  getDatasetInfo: WorkspaceService['getDatasetInfo'] = (p) => this.bridge.getDatasetInfo(p)
  pickDataset: WorkspaceService['pickDataset'] = () => this.bridge.pickDataset()

  watchScript(scriptPath: string, onChange: () => void): Unsubscribe {
    const bridge = this.bridge
    let id: string | null = null
    let cancelled = false
    const off = bridge.onScriptChanged((watchId) => {
      if (watchId === id) onChange()
    })
    bridge
      .watchScript(scriptPath)
      .then((wid) => {
        if (cancelled) void bridge.unwatchScript(wid)
        else id = wid
      })
      .catch(() => undefined) // Phase 2: surface errors
    return () => {
      cancelled = true
      off()
      if (id) void bridge.unwatchScript(id)
    }
  }
}

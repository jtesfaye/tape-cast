import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { IPC } from '../shared/ipc'
import { DEFAULT_SETTINGS, type AppSettings } from '../shared/types'

const NOT_IMPL_DATA = 'Not implemented (Phase 1.2): data loading'

function settingsFile(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function readSettings(): AppSettings {
  try {
    if (existsSync(settingsFile())) {
      return { ...DEFAULT_SETTINGS, ...JSON.parse(readFileSync(settingsFile(), 'utf8')) }
    }
  } catch {
    // fall through to defaults
  }
  return { ...DEFAULT_SETTINGS }
}

function registerIpc(): void {
  ipcMain.handle(IPC.getSettings, () => readSettings())
  ipcMain.handle(IPC.setSettings, (_e, patch: Partial<AppSettings>) => {
    const next = { ...readSettings(), ...patch }
    writeFileSync(settingsFile(), JSON.stringify(next, null, 2))
    return next
  })
  ipcMain.handle(IPC.pickDataset, async () => {
    const r = await dialog.showOpenDialog({
      properties: ['openFile', 'openDirectory'],
      filters: [{ name: 'Datasets', extensions: ['parquet', 'csv'] }]
    })
    return r.canceled ? null : r.filePaths[0]
  })
  ipcMain.handle(IPC.loadMarketData, () => {
    throw new Error(NOT_IMPL_DATA)
  })
  ipcMain.handle(IPC.getDatasetInfo, () => {
    throw new Error(NOT_IMPL_DATA)
  })
  ipcMain.handle(IPC.runIndicator, () => {
    throw new Error('Not implemented (Phase 2)')
  })
  ipcMain.handle(IPC.watchScript, () => {
    throw new Error('Not implemented (Phase 2)')
  })
  ipcMain.handle(IPC.unwatchScript, () => undefined)
  ipcMain.handle(IPC.runBacktest, () => {
    throw new Error('Not implemented (Phase 3)')
  })
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    backgroundColor: '#0b0e14',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

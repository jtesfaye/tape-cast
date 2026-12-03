import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { IPC, type SmokeEvent } from '../shared/ipc'
import type { AppSettings, LoadOptions, PickKind, SmokePass, Timeframe } from '../shared/types'
import { PythonBridge } from './pythonBridge'
import { SettingsStore } from './settings'

const SMOKE = process.env.WORKSHOP_SMOKE === '1'
const SMOKE_PASS: SmokePass | null = SMOKE
  ? ((process.env.WORKSHOP_SMOKE_PASS as SmokePass | undefined) ?? 'main')
  : null
if (SMOKE) {
  // Isolate smoke runs from the user's real settings. The folder is persistent
  // across passes (so persistence can be verified) and is reset by scripts/smoke.mjs.
  app.setPath(
    'userData',
    process.env.WORKSHOP_SMOKE_USERDATA ?? join(app.getPath('temp'), 'backtest-workshop-smoke-userdata')
  )
}

let mainWindow: BrowserWindow | null = null
const settings = new SettingsStore(true)

const repoRoot = app.getAppPath() // `electron .` -> repo root
const python = new PythonBridge({
  repoRoot,
  tempDir: join(app.getPath('temp'), 'backtest-workshop'),
  getPythonPath: () => settings.get().pythonPath,
  onProgress: (p) => mainWindow?.webContents.send(IPC.loadProgress, p)
})

function registerIpc(): void {
  ipcMain.handle(IPC.getSettings, () => settings.get())
  ipcMain.handle(IPC.setSettings, (_e, patch: Partial<AppSettings>) => settings.set(patch))
  ipcMain.handle(IPC.getRuntime, () => ({ smoke: SMOKE, smokePass: SMOKE_PASS }))
  ipcMain.handle(IPC.loadMarketData, (_e, source: string, tf: Timeframe, opts: LoadOptions) =>
    python.loadMarketData(source, tf, opts ?? {})
  )
  ipcMain.handle(IPC.getDatasetInfo, (_e, source: string) => python.getDatasetInfo(source))
  ipcMain.handle(IPC.pickDataset, async (_e, kind: PickKind) => {
    const opts =
      kind === 'file'
        ? {
            properties: ['openFile' as const],
            filters: [{ name: 'OHLCV data', extensions: ['parquet', 'csv'] }]
          }
        : { properties: ['openDirectory' as const] }
    const r = mainWindow
      ? await dialog.showOpenDialog(mainWindow, opts)
      : await dialog.showOpenDialog(opts)
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })
  ipcMain.handle(IPC.smokeReport, async (_e, ev: SmokeEvent) => {
    if (!SMOKE) return
    console.log(ev.line)
    if (!ev.final) return
    let code = ev.final.ok ? 0 : 1
    try {
      const suffix = SMOKE_PASS === 'main' ? '' : `-${SMOKE_PASS}`
      const png = join(app.getPath('temp'), `backtest-workshop-smoke${suffix}.png`)
      await mkdir(app.getPath('temp'), { recursive: true })
      const img = await mainWindow!.webContents.capturePage()
      await writeFile(png, img.toPNG())
      console.log(`SMOKE_SCREENSHOT ${png}`)
    } catch (e) {
      console.log(`SMOKE_FAIL screenshot: ${(e as Error).message}`)
      code = 1
    }
    python.dispose()
    app.exit(code)
  })
}

function createWindow(): void {
  // WORKSHOP_SMOKE_SIZE=1024x720 lets smoke runs exercise narrow layouts
  const m = SMOKE ? /^(\d+)x(\d+)$/.exec(process.env.WORKSHOP_SMOKE_SIZE ?? '') : null
  const win = new BrowserWindow({
    width: m ? Number(m[1]) : 1440,
    height: m ? Number(m[2]) : 900,
    useContentSize: true,
    backgroundColor: settings.get().theme === 'dark' ? '#0d1017' : '#f4f5f7',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  mainWindow = win
  win.on('closed', () => (mainWindow = null))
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

app.on('before-quit', () => python.dispose())
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || SMOKE) app.quit()
})

import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell, type MenuItemConstructorOptions } from 'electron'
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import {
  IPC,
  type ScriptChangeMessage,
  type ScriptKind,
  type SmokeEvent,
  type TerminalDataEvent,
  type TerminalExitEvent,
  type TerminalSessionInfo,
  type WatchSlot
} from '../shared/ipc'
import type {
  AppSettings,
  LoadOptions,
  PickKind,
  Result,
  RunBacktestRequest,
  RunIndicatorRequest,
  ScriptEntry,
  SmokePass,
  Timeframe
} from '../shared/types'
import { IndicatorWorkerClient } from './indicatorWorker'
import { TradeEmbedConvertRunner } from './tradeEmbedConvert'
import { pythonExists, tradeEmbedRunsRoot, workshopCacheRoot } from './tradeEmbedPaths'
import { TradeEmbedWorkerClient } from './tradeEmbedWorker'
import type {
  TradeEmbedConvertOptions,
  TradeEmbedDivergentQuery,
  TradeEmbedNeighborQuery,
  TradeEmbedProjectionQuery,
  TradeEmbedWindowsQuery
} from '../shared/tradeEmbed'
import { tryLoadNodePtySpawn } from './nodePty'
import { PythonBridge } from './pythonBridge'
import { ScriptWatcher } from './scriptWatcher'
import { SettingsStore } from './settings'
import { TerminalSessions } from './terminalSessions'
import { loginShell, terminalEnv, workspaceCwd } from './terminalEnv'
import { ClaudeCodeProvider } from './agent/ClaudeCodeProvider'
import { appendAgentLog } from './agent/log'
import { MockProvider } from './agent/MockProvider'
import { registerAgentIpc } from './agent/registerAgentIpc'
import { SessionManager } from './agent/sessionManager'
import { workshopPaths } from './agent/sessionStore'
import { resolvePython } from './pythonPath'

const MAX_SCRIPT_BYTES = 2_000_000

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
const repoRoot = app.getAppPath() // `electron .` -> repo root
const settings = new SettingsStore(true, join(repoRoot, 'indicators', 'ema.py'), join(repoRoot, 'strategies', 'ema_cross.py'))
const IS_DEV = Boolean(process.env.VITE_DEV_SERVER_URL)

const emitScriptChange = (m: ScriptChangeMessage): void => mainWindow?.webContents.send(IPC.scriptChanged, m)
const watcher = new ScriptWatcher(emitScriptChange)
const strategyWatcher = new ScriptWatcher(emitScriptChange, 50, 's')
const python = new PythonBridge({
  repoRoot,
  tempDir: join(app.getPath('temp'), 'backtest-workshop'),
  getPythonPath: () => resolvePython(repoRoot, settings.get().pythonPath),
  onProgress: (p) => mainWindow?.webContents.send(IPC.loadProgress, p)
})

const ptyLoad = tryLoadNodePtySpawn(join(repoRoot, 'package.json'))
if (!ptyLoad.ok) console.error(ptyLoad.error)

function sendToRenderer(channel: string, payload: TerminalDataEvent | TerminalExitEvent): void {
  const win = mainWindow
  if (!win || win.isDestroyed()) return
  try {
    win.webContents.send(channel, payload)
  } catch {
    // window is closing
  }
}

/** Login shell at the repo root. The renderer only writes keystrokes; it never picks the executable. */
const terminals = new TerminalSessions(
  ptyLoad.ok
    ? ptyLoad.spawn
    : () => {
        throw new Error(ptyLoad.ok ? '' : ptyLoad.error)
      },
  () => {
    const shell = loginShell(process.env, process.platform)
    return {
      file: shell.file,
      args: shell.args,
      cwd: workspaceCwd(repoRoot),
      env: terminalEnv(process.env, homedir(), process.platform)
    }
  },
  {
    onData: (id, data) => sendToRenderer(IPC.terminalData, { id, data }),
    onExit: (ev) => sendToRenderer(IPC.terminalExit, ev)
  }
)

/** Persistent Python worker: started lazily (warmed after the window loads), restarted on crash/timeout. */
const agentPaths = workshopPaths(repoRoot)
const useMockAgent = process.env.WORKSHOP_AGENT === 'mock'
const claudeProvider = new ClaudeCodeProvider({ log: (line) => appendAgentLog(agentPaths.logs, line) })
const mockProvider = new MockProvider()
function sendAgent(channel: string, payload: unknown): void {
  const win = mainWindow
  if (!win || win.isDestroyed()) return
  try {
    win.webContents.send(channel, payload)
  } catch {
    // window is closing
  }
}
const agents = new SessionManager({
  workspaceRoot: repoRoot,
  defaultProvider: useMockAgent ? 'mock' : 'claude-code',
  providerFor: (id) => (id === 'mock' ? mockProvider : claudeProvider),
  getAllowedTools: () => settings.get().agentAllowedTools,
  getPermissionMode: () => settings.get().agentPermissionMode,
  onSync: (sync) => sendAgent(IPC.agentSync, sync),
  onSessions: (list) => sendAgent(IPC.agentSessions, list),
  openExternal: async (url) => {
    await shell.openExternal(url)
  }
})

const indicatorWorker = new IndicatorWorkerClient({
  repoRoot,
  getPythonPath: () => resolvePython(repoRoot, settings.get().pythonPath),
  getTimeoutMs: () => settings.get().indicatorTimeoutSec * 1000,
  getBacktestTimeoutMs: () => settings.get().backtestTimeoutSec * 1000,
  log: (m) => console.log(m)
})

const tradeEmbedConvert = new TradeEmbedConvertRunner({
  runsRoot: tradeEmbedRunsRoot(app.getPath('userData')),
  tempDir: join(app.getPath('temp'), 'backtest-workshop-trade-embed'),
  getPythonPath: () => settings.get().tradeEmbedPythonPath,
  getCacheDir: () => workshopCacheRoot(repoRoot),
  onProgress: (p) => mainWindow?.webContents.send(IPC.tradeEmbedProgress, p),
  log: (m) => console.log(m)
})
const tradeEmbedWorker = new TradeEmbedWorkerClient({
  getPythonPath: () => settings.get().tradeEmbedPythonPath,
  log: (m) => console.log(m)
})

/** Smoke mode: temp copies of two example scripts that the perf pass "saves" over and over. */
const SMOKE_SCRIPT_DIR = join(app.getPath('temp'), 'backtest-workshop-smoke-scripts')
const SMOKE_SOURCES = { ema: 'ema.py', fvg: 'fvg.py', rsi: 'rsi.py', sessions: 'sessions_sweeps.py' }
// the combined demo lives in its own folder together with the scripts it composes (it loads its siblings by path)
const SMOKE_DEMO_DIR = join(SMOKE_SCRIPT_DIR, 'demo')
const smokeScripts = SMOKE
  ? {
      ...(Object.fromEntries(Object.keys(SMOKE_SOURCES).map((k) => [k, join(SMOKE_SCRIPT_DIR, `perf_${k}.py`)])) as {
        ema: string; fvg: string; rsi: string; sessions: string
      }),
      demo: join(SMOKE_DEMO_DIR, 'demo_all.py'),
      strategy: join(SMOKE_SCRIPT_DIR, 'smoke_strategy.py')
    }
  : null
const smokeOriginals = new Map<string, string>()
if (smokeScripts) {
  mkdirSync(SMOKE_SCRIPT_DIR, { recursive: true })
  for (const [key, dest] of Object.entries(smokeScripts)) {
    if (key === 'demo' || key === 'strategy') continue
    copyFileSync(join(repoRoot, 'indicators', SMOKE_SOURCES[key as keyof typeof SMOKE_SOURCES]), dest)
    smokeOriginals.set(dest, readFileSync(dest, 'utf8'))
  }
  mkdirSync(SMOKE_DEMO_DIR, { recursive: true })
  for (const f of ['demo_all.py', ...Object.values(SMOKE_SOURCES)]) {
    copyFileSync(join(repoRoot, 'indicators', f), join(SMOKE_DEMO_DIR, f))
  }
  smokeOriginals.set(smokeScripts.demo, readFileSync(smokeScripts.demo, 'utf8'))
  // the backtest pass runs (and "edits") a temp copy of the real example strategy
  copyFileSync(join(repoRoot, 'strategies', 'ema_cross.py'), smokeScripts.strategy)
  smokeOriginals.set(smokeScripts.strategy, readFileSync(smokeScripts.strategy, 'utf8'))
}
let smokeSaves = 0

/** Re-save a smoke script the way editors do (write temp file, rename over the target). */
function smokeTouch(path: string, broken = false): void {
  const base = smokeOriginals.get(path)
  if (base === undefined) return
  const tmp = `${path}.tmp${++smokeSaves}`
  writeFileSync(tmp, broken ? 'def compute(df, params:\n' : `${base}\n# smoke save ${smokeSaves}\n`)
  renameSync(tmp, path)
}

/** Capture the window to a PNG. An unfocused window can hand back a stale compositor frame: raise + repaint first. */
async function capturePng(name: string): Promise<string> {
  const png = join(app.getPath('temp'), `backtest-workshop-smoke${name ? `-${name}` : ''}.png`)
  await mkdir(app.getPath('temp'), { recursive: true })
  mainWindow!.show()
  mainWindow!.moveTop()
  mainWindow!.webContents.invalidate()
  await new Promise((r) => setTimeout(r, 800))
  const img = await mainWindow!.webContents.capturePage()
  await writeFile(png, img.toPNG())
  return png
}

function registerIpc(): void {
  registerAgentIpc(ipcMain, agents)
  ipcMain.handle(IPC.getSettings, () => settings.get())
  ipcMain.handle(IPC.setSettings, (_e, patch: Partial<AppSettings>) => settings.set(patch))
  ipcMain.handle(IPC.getRuntime, () => ({ smoke: SMOKE, smokePass: SMOKE_PASS, smokeScripts }))
  ipcMain.handle(IPC.loadMarketData, (_e, source: string, tf: Timeframe, opts: LoadOptions) =>
    python.loadMarketData(source, tf, opts ?? {})
  )
  ipcMain.handle(IPC.getDatasetInfo, (_e, source: string) => python.getDatasetInfo(source))

  // ---- indicator scripts ----
  ipcMain.handle(IPC.runIndicator, (_e, req: RunIndicatorRequest) => indicatorWorker.run(req))
  ipcMain.handle(IPC.describeScript, (_e, path: string) => indicatorWorker.describe(path))
  ipcMain.handle(IPC.runBacktest, (_e, req: RunBacktestRequest) => indicatorWorker.backtest(req))
  ipcMain.handle(IPC.tradeEmbedConvert, (_e, backtest: unknown, options?: TradeEmbedConvertOptions) =>
    tradeEmbedConvert.convert(backtest, options ?? {})
  )
  ipcMain.handle(IPC.tradeEmbedCancelConvert, () => {
    tradeEmbedConvert.cancel()
  })
  ipcMain.handle(IPC.tradeEmbedListRuns, () => tradeEmbedConvert.listRuns())
  ipcMain.handle(IPC.tradeEmbedOpenRun, async (_e, runId: string) => {
    const info = await tradeEmbedConvert.readRun(runId)
    if (!info) return { ok: false as const, error: { code: 'SOURCE_NOT_FOUND' as const, message: `Trade Embed run not found: ${runId}` } }
    const opened = await tradeEmbedWorker.open(info.dir)
    if (!opened.ok) return opened
    return { ok: true as const, data: info }
  })
  ipcMain.handle(IPC.tradeEmbedCloseRun, () => {
    tradeEmbedWorker.close()
  })
  ipcMain.handle(IPC.tradeEmbedPing, () => tradeEmbedWorker.ping())
  ipcMain.handle(IPC.tradeEmbedReport, () => tradeEmbedWorker.report())
  ipcMain.handle(IPC.tradeEmbedProjection, (_e, query?: TradeEmbedProjectionQuery) => tradeEmbedWorker.projection(query ?? {}))
  ipcMain.handle(IPC.tradeEmbedNeighbors, (_e, query: TradeEmbedNeighborQuery) => tradeEmbedWorker.neighbors(query))
  ipcMain.handle(IPC.tradeEmbedDivergentPairs, (_e, query?: TradeEmbedDivergentQuery) => tradeEmbedWorker.divergentPairs(query ?? {}))
  ipcMain.handle(IPC.tradeEmbedWindows, (_e, query: TradeEmbedWindowsQuery) => tradeEmbedWorker.windows(query))
  ipcMain.handle(IPC.tradeEmbedPythonStatus, () => {
    const path = settings.get().tradeEmbedPythonPath
    return { path, configured: Boolean(path), exists: pythonExists(path) }
  })
  ipcMain.handle(IPC.pickTradeEmbedPython, async () => {
    const opts = {
      properties: ['openFile' as const],
      filters: [
        { name: 'Python interpreter', extensions: ['exe', ''] },
        { name: 'All files', extensions: ['*'] }
      ]
    }
    const r = mainWindow ? await dialog.showOpenDialog(mainWindow, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })
  ipcMain.handle(IPC.readClipboard, () => {
    const text = clipboard.readText()
    return text.length > 1_000_000 ? text.slice(0, 1_000_000) : text
  })
  ipcMain.handle(IPC.terminalOpen, (_e, cols: number, rows: number): Result<TerminalSessionInfo> => {
    try {
      return { ok: true, data: terminals.open(cols, rows) }
    } catch (e) {
      return { ok: false, error: { code: 'SPAWN_FAILED', message: (e as Error).message } }
    }
  })
  ipcMain.handle(IPC.terminalWrite, (_e, id: string, data: string) => terminals.write(id, data))
  ipcMain.handle(IPC.terminalResize, (_e, id: string, cols: number, rows: number) => terminals.resize(id, cols, rows))
  ipcMain.handle(IPC.terminalClose, (_e, id: string) => terminals.close(id))
  ipcMain.handle(IPC.watchScript, async (_e, path: string, slot?: WatchSlot): Promise<Result<{ watchId: string }>> => {
    try {
      return { ok: true, data: { watchId: await (slot === 'strategy' ? strategyWatcher : watcher).watch(path) } }
    } catch (e) {
      return { ok: false, error: { code: 'UNKNOWN', message: `Could not watch script: ${(e as Error).message}` } }
    }
  })
  ipcMain.handle(IPC.unwatchScript, async (_e, watchId: string) => {
    await watcher.unwatch(watchId) // ids are unique per watcher (prefix): only the owner reacts
    await strategyWatcher.unwatch(watchId)
  })
  ipcMain.handle(IPC.pickScript, async (_e, kind?: ScriptKind) => {
    const opts = {
      defaultPath: join(repoRoot, kind === 'strategies' ? 'strategies' : 'indicators'),
      properties: ['openFile' as const],
      filters: [{ name: kind === 'strategies' ? 'Python strategy' : 'Python indicator', extensions: ['py'] }]
    }
    const r = mainWindow ? await dialog.showOpenDialog(mainWindow, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })
  ipcMain.handle(IPC.writeClipboard, (_e, text: string) => {
    if (typeof text === 'string' && text.length < 1_000_000) clipboard.writeText(text)
  })
  ipcMain.handle(IPC.listScripts, async (_e, kind?: ScriptKind): Promise<ScriptEntry[]> => {
    const dir = join(repoRoot, kind === 'strategies' ? 'strategies' : 'indicators')
    try {
      return (await readdir(dir))
        .filter((n) => n.endsWith('.py') && !n.startsWith('.') && !n.startsWith('_'))
        .sort()
        .map((n) => ({ path: join(dir, n), name: n }))
    } catch {
      return []
    }
  })
  ipcMain.handle(IPC.readScriptText, async (_e, path: string): Promise<Result<string>> => {
    try {
      if (extname(path).toLowerCase() !== '.py') {
        return { ok: false, error: { code: 'UNKNOWN', message: 'Only .py scripts can be read' } }
      }
      if ((await stat(path)).size > MAX_SCRIPT_BYTES) {
        return { ok: false, error: { code: 'UNKNOWN', message: 'Script is too large to display' } }
      }
      return { ok: true, data: await readFile(path, 'utf8') }
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'SCRIPT_NOT_FOUND' : 'UNKNOWN'
      return { ok: false, error: { code, message: (e as Error).message } }
    }
  })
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
    if (ev.touchScript) smokeTouch(ev.touchScript)
    if (ev.breakScript) smokeTouch(ev.breakScript, true)
    if (ev.line) console.log(ev.line)
    if (ev.checkClipboard) {
      const t = clipboard.readText()
      const ok = t.includes('Script: ') && t.includes('Parameters: ') && t.includes('Traceback:') && t.includes('File "')
      console.log(ok ? `SMOKE_CLIPBOARD_OK length=${t.length} script=1 params=1 traceback=1` : `SMOKE_FAIL clipboard content: ${t.slice(0, 80)}`)
    }
    if (ev.screenshot) {
      try {
        console.log(`SMOKE_SCREENSHOT ${await capturePng(ev.screenshot)}`)
      } catch (e) {
        console.log(`SMOKE_FAIL screenshot ${ev.screenshot}: ${(e as Error).message}`)
      }
    }
    if (!ev.final) return
    let code = ev.final.ok ? 0 : 1
    try {
      // the 'indicators' pass has named mid-pass shots; its final frame must not overwrite them
      const name = SMOKE_PASS === 'main' ? '' : SMOKE_PASS === 'indicators' || SMOKE_PASS === 'backtest' ? `${SMOKE_PASS}-final` : SMOKE_PASS!
      console.log(`SMOKE_SCREENSHOT ${await capturePng(name)}`)
    } catch (e) {
      console.log(`SMOKE_FAIL screenshot: ${(e as Error).message}`)
      code = 1
    }
    python.dispose()
    indicatorWorker.dispose()
    tradeEmbedConvert.dispose()
    tradeEmbedWorker.dispose()
    terminals.closeAll()
    await agents.shutdown()
    await watcher.stop()
    await strategyWatcher.stop()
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
      sandbox: true,
      // smoke runs often sit behind other windows: don't let the compositor throttle/stale-freeze the frame
      backgroundThrottling: !SMOKE
    }
  })
  mainWindow = win
  if (SMOKE) {
    // surface renderer console lines starting with "[trace]" in the smoke log (diagnostics; electron >= 35 passes one event object)
    win.webContents.on('console-message', (...args: unknown[]) => {
      const a = args[0] as { message?: string } | undefined
      const msg = a && typeof a === 'object' && 'message' in a ? a.message : String(args[2])
      if (msg?.startsWith('[trace]')) console.log(msg)
    })
  }
  win.webContents.once('did-finish-load', () => indicatorWorker.warmUp()) // hide Python start-up
  win.on('closed', () => (mainWindow = null))
  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

/**
 * Application menu without Electron's default Cmd/Ctrl+R "Reload": that shortcut is
 * "Run Indicator" in this app. Reload / DevTools exist only in dev (Cmd/Ctrl+Shift+R).
 */
function buildMenu(): Menu {
  const isMac = process.platform === 'darwin'
  const view: MenuItemConstructorOptions[] = [{ role: 'togglefullscreen' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }]
  if (IS_DEV) {
    view.unshift(
      { role: 'forceReload', accelerator: 'CmdOrCtrl+Shift+R' },
      { role: 'toggleDevTools' },
      { type: 'separator' }
    )
  }
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { label: 'View', submenu: view },
    { role: 'windowMenu' }
  ]
  return Menu.buildFromTemplate(template)
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(buildMenu())
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  python.dispose()
  indicatorWorker.dispose()
  tradeEmbedConvert.dispose()
  tradeEmbedWorker.dispose()
  terminals.closeAll()
  void agents.shutdown()
  void watcher.stop()
  void strategyWatcher.stop()
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || SMOKE) app.quit()
})

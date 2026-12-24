import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_ALLOWED_TOOLS, isAfterEdit, isPermissionMode, isViewId } from '../shared/agent'
import { clampDrawerWidth, clampSidebarWidth, clampTerminalHeight } from '../shared/layout'
import { customRangeSyntaxError } from '../shared/customRange'
import { DEFAULT_SETTINGS, TIMEFRAMES, type AppSettings, type CustomRange } from '../shared/types'

const TOOL_TOKEN = /^[A-Za-z][A-Za-z0-9_-]*(\([^)]{0,80}\))?$/

function sanitizeTools(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_ALLOWED_TOOLS]
  return raw.filter((t): t is string => typeof t === 'string' && TOOL_TOKEN.test(t) && !/dangerously-skip-permissions/i.test(t))
}

const PRESETS = ['auto', '30d', '90d', '1y', 'all', 'custom']

function sanitizeCustomRange(raw: unknown): CustomRange | null {
  if (!raw || typeof raw !== 'object') return null
  const start = (raw as { start?: unknown }).start
  const end = (raw as { end?: unknown }).end
  if (typeof start !== 'string' || typeof end !== 'string') return null
  const range = { start: start.trim(), end: end.trim() }
  if (customRangeSyntaxError(range)) return null
  return range
}

function file(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function sanitizeScriptParams(raw: unknown): AppSettings['scriptParams'] {
  const out: AppSettings['scriptParams'] = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [path, params] of Object.entries(raw as Record<string, unknown>)) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) continue
    const clean: Record<string, number | string | boolean> = {}
    for (const [k, v] of Object.entries(params as Record<string, unknown>)) {
      if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') clean[k] = v
    }
    out[path] = clean
  }
  return out
}

function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)
}

/** Merge stored values over defaults, discarding anything invalid. */
export function sanitize(
  raw: Partial<AppSettings>,
  defaultScriptPath: string | null = null,
  defaultStrategyPath: string | null = null
): AppSettings {
  const s: AppSettings = { ...DEFAULT_SETTINGS, activeScriptPath: defaultScriptPath, activeStrategyPath: defaultStrategyPath }
  if (typeof raw.activeStrategyPath === 'string' && raw.activeStrategyPath) s.activeStrategyPath = raw.activeStrategyPath
  s.strategyParams = sanitizeScriptParams(raw.strategyParams)
  if (isHexColor(raw.tradeWinColor)) s.tradeWinColor = raw.tradeWinColor
  if (isHexColor(raw.tradeLossColor)) s.tradeLossColor = raw.tradeLossColor
  if (typeof raw.showTradeBoxes === 'boolean') s.showTradeBoxes = raw.showTradeBoxes
  if (typeof raw.backtestTimeoutSec === 'number' && raw.backtestTimeoutSec >= 1 && raw.backtestTimeoutSec <= 7200) {
    s.backtestTimeoutSec = Math.round(raw.backtestTimeoutSec)
  }
  if (typeof raw.activeScriptPath === 'string' && raw.activeScriptPath) s.activeScriptPath = raw.activeScriptPath
  s.scriptParams = sanitizeScriptParams(raw.scriptParams)
  if (typeof raw.indicatorTimeoutSec === 'number' && raw.indicatorTimeoutSec >= 1 && raw.indicatorTimeoutSec <= 3600) {
    s.indicatorTimeoutSec = Math.round(raw.indicatorTimeoutSec)
  }
  if (raw.theme === 'dark' || raw.theme === 'light') s.theme = raw.theme
  if (typeof raw.datasetPath === 'string' && raw.datasetPath) s.datasetPath = raw.datasetPath
  if (raw.timeframe && TIMEFRAMES.includes(raw.timeframe) && raw.timeframe !== '15s') s.timeframe = raw.timeframe
  s.customRange = sanitizeCustomRange(raw.customRange)
  if (raw.rangePreset && PRESETS.includes(raw.rangePreset)) s.rangePreset = raw.rangePreset
  if (s.rangePreset === 'custom' && !s.customRange) s.rangePreset = DEFAULT_SETTINGS.rangePreset
  if (typeof raw.autoReload === 'boolean') s.autoReload = raw.autoReload
  if (typeof raw.drawerOpen === 'boolean') s.drawerOpen = raw.drawerOpen
  if (typeof raw.drawerWidth === 'number') s.drawerWidth = clampDrawerWidth(raw.drawerWidth)
  if (typeof raw.terminalOpen === 'boolean') s.terminalOpen = raw.terminalOpen
  if (typeof raw.terminalHeight === 'number') s.terminalHeight = clampTerminalHeight(raw.terminalHeight)
  if (raw.pythonPath === null || typeof raw.pythonPath === 'string') s.pythonPath = raw.pythonPath
  if (raw.tradeEmbedPythonPath === null || typeof raw.tradeEmbedPythonPath === 'string') {
    s.tradeEmbedPythonPath = raw.tradeEmbedPythonPath
  }
  if (isViewId(raw.activeView)) s.activeView = raw.activeView
  if (typeof raw.sidebarWidth === 'number') s.sidebarWidth = clampSidebarWidth(raw.sidebarWidth)
  if (isPermissionMode(raw.agentPermissionMode)) s.agentPermissionMode = raw.agentPermissionMode
  s.agentAllowedTools = sanitizeTools(raw.agentAllowedTools)
  if (isAfterEdit(raw.agentAfterEdit)) s.agentAfterEdit = raw.agentAfterEdit
  if (typeof raw.showTurnCost === 'boolean') s.showTurnCost = raw.showTurnCost
  if (typeof raw.agentAutoRetry === 'boolean') s.agentAutoRetry = raw.agentAutoRetry
  return s
}

export class SettingsStore {
  private cache: AppSettings | null = null

  constructor(
    private persist: boolean = true,
    private defaultScriptPath: string | null = null,
    private defaultStrategyPath: string | null = null
  ) {}

  get(): AppSettings {
    if (this.cache) return this.cache
    let raw: Partial<AppSettings> = {}
    try {
      if (existsSync(file())) raw = JSON.parse(readFileSync(file(), 'utf8'))
    } catch {
      // corrupt file -> defaults
    }
    this.cache = sanitize(raw, this.defaultScriptPath, this.defaultStrategyPath)
    return this.cache
  }

  set(patch: Partial<AppSettings>): AppSettings {
    this.cache = sanitize({ ...this.get(), ...patch }, this.defaultScriptPath, this.defaultStrategyPath)
    if (this.persist) {
      try {
        writeFileSync(file(), JSON.stringify(this.cache, null, 2))
      } catch (e) {
        console.error('could not write settings:', e)
      }
    }
    return this.cache
  }
}

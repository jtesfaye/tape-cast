import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_SETTINGS, TIMEFRAMES, type AppSettings } from '../shared/types'

const PRESETS = ['auto', '30d', '90d', '1y', 'all']

function file(): string {
  return join(app.getPath('userData'), 'settings.json')
}

/** Merge stored values over defaults, discarding anything invalid. */
function sanitize(raw: Partial<AppSettings>): AppSettings {
  const s: AppSettings = { ...DEFAULT_SETTINGS }
  if (raw.theme === 'dark' || raw.theme === 'light') s.theme = raw.theme
  if (typeof raw.datasetPath === 'string' && raw.datasetPath) s.datasetPath = raw.datasetPath
  if (raw.timeframe && TIMEFRAMES.includes(raw.timeframe) && raw.timeframe !== '15s') s.timeframe = raw.timeframe
  if (raw.rangePreset && PRESETS.includes(raw.rangePreset)) s.rangePreset = raw.rangePreset
  if (typeof raw.autoReload === 'boolean') s.autoReload = raw.autoReload
  if (typeof raw.drawerOpen === 'boolean') s.drawerOpen = raw.drawerOpen
  if (raw.pythonPath === null || typeof raw.pythonPath === 'string') s.pythonPath = raw.pythonPath
  return s
}

export class SettingsStore {
  private cache: AppSettings | null = null

  constructor(private persist: boolean = true) {}

  get(): AppSettings {
    if (this.cache) return this.cache
    let raw: Partial<AppSettings> = {}
    try {
      if (existsSync(file())) raw = JSON.parse(readFileSync(file(), 'utf8'))
    } catch {
      // corrupt file -> defaults
    }
    this.cache = sanitize(raw)
    return this.cache
  }

  set(patch: Partial<AppSettings>): AppSettings {
    this.cache = sanitize({ ...this.get(), ...patch })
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

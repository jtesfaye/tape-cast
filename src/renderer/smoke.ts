import { DEFAULT_DATASET_PATH, type SmokePass, type Timeframe } from '@shared/types'
import { workspace } from './services'
import { useAppStore } from './store/useAppStore'
import { useScriptStore } from './store/useScriptStore'
import { statusText } from './lib/scriptStatus'

const iso = (t: number): string => new Date(t * 1000).toISOString()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

class SmokeFail extends Error {}

async function waitRendered(tf: Timeframe, timeoutMs: number) {
  const t0 = Date.now()
  for (;;) {
    const s = useAppStore.getState()
    if (s.error) throw new SmokeFail(`load error: ${s.error.message}`)
    const r = s.rendered
    if (r && r.timeframe === tf && r.count > 0 && !s.loading) return r
    if (Date.now() - t0 > timeoutMs) throw new SmokeFail(`timeout waiting for ${tf} bars`)
    await sleep(100)
  }
}

/** Wait until the indicator output on screen belongs to `tf` and the run is finished. */
async function waitIndicator(tf: Timeframe, timeoutMs: number) {
  const t0 = Date.now()
  for (;;) {
    const s = useScriptStore.getState()
    if (s.scriptStatus.kind === 'error') {
      throw new SmokeFail(`indicator error: ${s.scriptStatus.traceback.trim().split('\n').slice(-3).join(' | ')}`)
    }
    if (s.scriptStatus.kind === 'synced' && s.lastOutput?.meta.timeframe === tf) return s
    if (Date.now() - t0 > timeoutMs) throw new SmokeFail(`timeout waiting for the ${tf} indicator run`)
    await sleep(100)
  }
}

/** smoke fails if the median save -> applied time reaches this (target is 400 ms; see SMOKE_PERF output) */
const PERF_GUARD_MS = 1000

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

/**
 * Real save -> chart loop: main re-saves the script like an editor (temp file + rename); the file watcher
 * triggers a run through the persistent worker; we read the store's save -> applied round trip
 * (from the file mtime to the output being applied) five times, warm.
 */
async function perfSave(scriptPath: string, label: string, limitMs: number | null): Promise<void> {
  const sc = useScriptStore
  await sc.getState().selectScript(scriptPath)
  await waitIndicator('5m', 60_000) // first run on this script (worker + bars already warm)
  const round: number[] = []
  const runner: number[] = []
  const detect: number[] = []
  for (let i = 0; i < 5; i++) {
    await sleep(400)
    const prev = sc.getState().timings
    await workspace.reportSmoke('', undefined, scriptPath) // main saves the file
    const t0 = Date.now()
    for (;;) {
      const s = sc.getState()
      if (s.scriptStatus.kind === 'error') throw new SmokeFail(`${label}: ${s.scriptStatus.traceback.slice(-200)}`)
      if (s.timings && s.timings !== prev && s.timings.reason === 'file' && s.scriptStatus.kind === 'synced') {
        round.push(s.timings.roundTripMs)
        runner.push(s.timings.runnerMs ?? -1)
        detect.push(s.timings.detectLatencyMs ?? -1)
        break
      }
      if (Date.now() - t0 > 20_000) throw new SmokeFail(`${label}: no reload after save #${i + 1}`)
      await sleep(5)
    }
  }
  const m = median(round)
  await workspace.reportSmoke(
    `SMOKE_PERF script=${label} tf=5m save_to_applied_ms=${Math.round(m)} runner_total_ms=${median(runner)} ` +
      `detect_ms=${Math.round(median(detect))} samples=[${round.map((x) => Math.round(x)).join(',')}]`
  )
  if (limitMs !== null && m >= limitMs) throw new SmokeFail(`${label}: save->applied median ${Math.round(m)}ms >= ${limitMs}ms`)
}

/** The 48px top bar must fit the window: nothing clipped, nothing wrapped. */
function layoutProblem(): string | null {
  const header = document.querySelector('header')
  if (!header) return 'no top bar'
  const w = window.innerWidth
  const hr = header.getBoundingClientRect()
  if (Math.round(hr.height) !== 48) return `top bar height ${hr.height} != 48`
  if (header.scrollWidth > header.clientWidth + 1) return `top bar overflows (${header.scrollWidth} > ${header.clientWidth})`
  for (const el of Array.from(header.querySelectorAll('button, label'))) {
    const r = el.getBoundingClientRect()
    const name = (el.textContent ?? '').trim() || el.getAttribute('aria-label') || el.tagName
    if (r.right > w + 0.5 || r.left < -0.5) return `"${name}" is cut off (right=${Math.round(r.right)} > ${w})`
    if (r.height > 34) return `"${name}" wraps (height ${Math.round(r.height)})`
  }
  const footer = document.querySelector('footer')
  if (!footer) return 'no status bar'
  const fr = footer.getBoundingClientRect()
  if (Math.round(fr.height) !== 24) return `status bar wraps/resizes (height ${fr.height} != 24)`
  if (footer.scrollWidth > footer.clientWidth + 1) return `status bar overflows (${footer.scrollWidth} > ${footer.clientWidth})`
  return null
}

/** Pass 1: load 5m and 1h through the normal store/service path + layout check. */
async function passMain(): Promise<void> {
  const st = useAppStore.getState
  await st().init({ autoLoad: false })
  if (st().datasetPath !== DEFAULT_DATASET_PATH) throw new SmokeFail('unexpected dataset path')
  for (const tf of ['5m', '1h'] as const) {
    void st().setTimeframe(tf)
    const r = await waitRendered(tf, 80_000)
    await workspace.reportSmoke(`SMOKE_OK bars=${r.count} first=${iso(r.first)} last=${iso(r.last)} tf=${tf}`)
    // Indicator wiring: the default script (indicators/ema.py) must run on exactly these bars, and
    // re-run by itself when the timeframe (= new bars) changes.
    if (tf === '5m') await useScriptStore.getState().init()
    const s = await waitIndicator(tf, 60_000)
    const out = s.lastOutput!
    const pts = out.overlays.lines.reduce((n, l) => n + l.data.length, 0)
    const times = out.overlays.lines.flatMap((l) => l.data.map((p) => p.time))
    if (times.length && (Math.min(...times) < r.first || Math.max(...times) > r.last)) {
      throw new SmokeFail('indicator output lies outside the chart bars')
    }
    await workspace.reportSmoke(
      `SMOKE_INDICATOR_OK tf=${tf} script=${out.meta.script_name} status="${statusText(s.scriptStatus)}" ` +
        `lines=${out.overlays.lines.length} points=${pts} bars=${out.meta.bar_count}`
    )
  }
  await sleep(300) // let layout settle
  const problem = layoutProblem()
  if (problem) throw new SmokeFail(`layout: ${problem}`)
  await workspace.reportSmoke(`SMOKE_LAYOUT_OK width=${window.innerWidth}`)

  // Save -> overlays-applied latency through the real watcher + persistent worker (warm, 5m default window).
  const scripts = (await workspace.getRuntimeFlags()).smokeScripts
  if (!scripts) throw new SmokeFail('no smoke scripts provided by main')
  void st().setTimeframe('5m')
  await waitRendered('5m', 80_000)
  // Target is < 400 ms (printed above for every run). The assertion is only a regression guard (the old
  // one-process-per-run path took 3-4 s): wall-clock numbers swing with machine load.
  await perfSave(scripts.fvg, 'perf_fvg.py', PERF_GUARD_MS)
  await perfSave(scripts.ema, 'perf_ema.py', PERF_GUARD_MS)
}

/** Pass 2: change theme + timeframe via the store, confirm main stored them, quit. */
async function passPersistSet(): Promise<void> {
  const st = useAppStore.getState
  await st().init({ autoLoad: false })
  if (st().theme !== 'light') st().toggleTheme()
  void st().setTimeframe('15m')
  await waitRendered('15m', 80_000)
  const saved = await workspace.getSettings() // IPC is ordered: the writes above have landed
  if (saved.theme !== 'light' || saved.timeframe !== '15m') {
    throw new SmokeFail(`settings not stored by main: theme=${saved.theme} tf=${saved.timeframe}`)
  }
  await workspace.reportSmoke('SMOKE_PERSIST_SET theme=light tf=15m')
}

/** Pass 3 (fresh process, same userData): settings must be restored. */
async function passPersistCheck(): Promise<void> {
  const st = useAppStore.getState
  await st().init({ autoLoad: false })
  await sleep(300) // let React apply the theme class
  const { theme, timeframe } = st()
  const applied = document.documentElement.classList.contains('light')
  if (theme !== 'light' || timeframe !== '15m' || !applied) {
    throw new SmokeFail(`not restored: theme=${theme} tf=${timeframe} lightClass=${applied}`)
  }
  await workspace.reportSmoke(`SMOKE_PERSIST_OK theme=${theme} tf=${timeframe}`)
}

export async function runSmoke(pass: SmokePass): Promise<void> {
  try {
    if (pass === 'main') await passMain()
    else if (pass === 'persist-set') await passPersistSet()
    else await passPersistCheck()
    await workspace.reportSmoke('SMOKE_DONE', { ok: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await workspace.reportSmoke(`SMOKE_FAIL ${msg}`, { ok: false })
  }
}

import { DEFAULT_DATASET_PATH, type SmokePass, type Timeframe } from '@shared/types'
import { workspace } from './services'
import { useAppStore } from './store/useAppStore'
import { useScriptStore } from './store/useScriptStore'
import { statusText } from './lib/scriptStatus'
import { useOverlayStore } from './store/useOverlayStore'
import { getChartHandle, getOverlayStats } from './chart/chartHandle'
import type { LayerKind } from './chart/overlayModel'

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

/**
 * The real chart must show a sensible window after a timeframe switch: at least 50 bars of data on screen
 * (guards against the viewport landing in the empty area right of the data).
 */
async function assertViewport(step: string): Promise<{ from: number; to: number }> {
  await sleep(200) // let the chart settle
  const r = getChartHandle()?.timeScale().getVisibleLogicalRange()
  const n = useAppStore.getState().bars.length
  if (!r) throw new SmokeFail(`viewport (${step}): no visible range`)
  const visibleBars = Math.min(r.to, n - 1) - Math.max(r.from, 0)
  if (visibleBars < 50) {
    throw new SmokeFail(`viewport (${step}): only ${Math.max(0, Math.round(visibleBars))} bars on screen (range ${r.from.toFixed(1)}..${r.to.toFixed(1)}, bars ${n})`)
  }
  await workspace.reportSmoke(`SMOKE_VIEWPORT_STEP ${step} visible_bars=${Math.round(visibleBars)} range=${r.from.toFixed(1)}..${r.to.toFixed(1)} bars=${n}`)
  return r
}

/** Wait (briefly) until a predicate over the overlay legend holds; the legend is filled after the real chart applied the overlays. */
async function waitLegend(label: string, pred: (l: ReturnType<typeof useOverlayStore.getState>['legend']) => boolean, ms = 15_000) {
  const t0 = Date.now()
  while (!pred(useOverlayStore.getState().legend)) {
    if (Date.now() - t0 > ms) throw new SmokeFail(`${label}: overlays not on the chart (legend=${useOverlayStore.getState().legend.map((e) => e.key).join(',')})`)
    await sleep(50)
  }
}
/** Proves the primitives really paint on the real chart (not just that they were attached). */
async function waitPainted(label: string, pred: (s: { zones: number; levels: number }) => boolean, ms = 10_000): Promise<void> {
  const t0 = Date.now()
  while (!pred(getOverlayStats())) {
    if (Date.now() - t0 > ms) throw new SmokeFail(`${label}: nothing painted on the chart (${JSON.stringify(getOverlayStats())})`)
    await sleep(50)
  }
}
const kinds = (legend: { kind: LayerKind }[], kind: LayerKind) => legend.filter((e) => e.kind === kind).length

/** Real-chart rendering paths: sub-pane lines (rsi), levels + markers (sessions), zones (fvg), and the error cycle. */
async function overlayChecks(scripts: { fvg: string; rsi: string; sessions: string }): Promise<void> {
  const sc = useScriptStore
  const report = (msg: string) => workspace.reportSmoke(msg)

  await sc.getState().selectScript(scripts.rsi)
  await waitIndicator('5m', 60_000)
  await waitLegend('rsi', (l) => l.some((e) => e.kind === 'line' && e.pane === 'rsi' && e.count > 0))
  await assertViewport('after-rsi-pane')
  await report(`SMOKE_OVERLAY_OK script=rsi lines=${kinds(useOverlayStore.getState().legend, 'line')} pane=rsi`)

  await sc.getState().selectScript(scripts.sessions)
  await waitIndicator('5m', 60_000)
  await waitLegend('sessions', (l) => kinds(l, 'level') >= 2 && kinds(l, 'marker') >= 1)
  await assertViewport('after-sessions-levels-markers')
  const lg = useOverlayStore.getState().legend
  await waitPainted('sessions levels', (s) => s.levels > 0)
  await report(`SMOKE_OVERLAY_OK script=sessions levels=${lg.filter((e) => e.kind === 'level').map((e) => `${e.label}x${e.count}`).join('+')} markers=${lg.filter((e) => e.kind === 'marker').map((e) => `${e.label}x${e.count}`).join('+')}`)

  // zones + the error cycle on the same script
  await sc.getState().selectScript(scripts.fvg)
  await waitIndicator('5m', 60_000)
  await waitLegend('fvg', (l) => kinds(l, 'zone') >= 1)
  const zones = useOverlayStore.getState().legend.filter((e) => e.kind === 'zone')
  await waitPainted('fvg zones', (s) => s.zones > 0)
  await report(`SMOKE_OVERLAY_OK script=fvg zones=${zones.map((e) => `${e.label}x${e.count}`).join('+')} painted=${getOverlayStats().zones}`)

  // Viewport on the REAL chart: the last bar is on screen after the overlays were applied, and an
  // indicator reload (a save) leaves the visible range exactly where it was (spec 5: no fitContent).
  const ts = getChartHandle()?.timeScale()
  if (!ts) throw new SmokeFail('viewport: no chart handle')
  const nBars = useAppStore.getState().bars.length
  await sleep(300)
  const before = ts.getVisibleLogicalRange()
  if (!before || before.from > nBars - 1 || before.to < nBars - 1) {
    throw new SmokeFail(`viewport: last bar not visible after applying overlays (range ${JSON.stringify(before)}, bars ${nBars})`)
  }
  const prevT = sc.getState().timings
  await workspace.reportSmoke('', undefined, scripts.fvg) // a save -> reload
  const tv = Date.now()
  while (sc.getState().timings === prevT || sc.getState().scriptStatus.kind !== 'synced') {
    if (Date.now() - tv > 20_000) throw new SmokeFail('viewport: no reload after save')
    await sleep(25)
  }
  await sleep(300)
  const after = ts.getVisibleLogicalRange()
  if (!after || Math.abs(after.from - before.from) > 1e-6 || Math.abs(after.to - before.to) > 1e-6) {
    throw new SmokeFail(`viewport moved on reload: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`)
  }
  await report(`SMOKE_VIEWPORT_OK from=${before.from.toFixed(2)} to=${before.to.toFixed(2)} bars=${nBars} unchanged_on_reload=1`)

  await sleep(400)
  await workspace.reportSmoke('', undefined, undefined, scripts.fvg) // main writes a syntax error
  const t0 = Date.now()
  while (sc.getState().scriptStatus.kind !== 'error') {
    if (Date.now() - t0 > 20_000) throw new SmokeFail('toast: no error status after breaking the script')
    await sleep(25)
  }
  await sleep(300)
  const toast = document.querySelector('[data-testid="script-error-toast"]')
  if (!toast) throw new SmokeFail('toast: error toast not shown')
  if (kinds(useOverlayStore.getState().legend, 'zone') < 1) throw new SmokeFail('toast: last good overlays were dropped on error')
  const text = toast.textContent ?? ''
  if (!text.includes('Syntax error') || !text.includes('Copy Traceback for Agent')) throw new SmokeFail(`toast: unexpected content "${text.slice(0, 80)}"`)
  await report(`SMOKE_TOAST_OK shown=1 syntax=1 overlays_kept=${kinds(useOverlayStore.getState().legend, 'zone')}`)

  await sleep(400)
  await workspace.reportSmoke('', undefined, scripts.fvg) // main restores a valid script
  const t1 = Date.now()
  while (sc.getState().scriptStatus.kind !== 'synced') {
    if (Date.now() - t1 > 20_000) throw new SmokeFail('toast: script did not recover after the fix')
    await sleep(25)
  }
  await sleep(300)
  if (document.querySelector('[data-testid="script-error-toast"]')) throw new SmokeFail('toast: still shown after a successful run')
  await report('SMOKE_TOAST_CLEARED ok=1')
  if (!document.querySelector('[data-testid="legend"]')) throw new SmokeFail('legend not rendered')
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
  await assertViewport('1h-after-switch-from-5m')
  void st().setTimeframe('5m')
  await waitRendered('5m', 80_000)
  await assertViewport('5m-after-switch-from-1h')
  // Target is < 400 ms (printed above for every run). The assertion is only a regression guard (the old
  // one-process-per-run path took 3-4 s): wall-clock numbers swing with machine load.
  await perfSave(scripts.fvg, 'perf_fvg.py', PERF_GUARD_MS)
  await perfSave(scripts.ema, 'perf_ema.py', PERF_GUARD_MS)
  await assertViewport('5m-after-perf-reloads')
  await overlayChecks(scripts)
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

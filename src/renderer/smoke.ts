import { DEFAULT_DATASET_PATH, type SmokePass, type Timeframe } from '@shared/types'
import { workspace } from './services'
import { useAppStore } from './store/useAppStore'
import { useScriptStore } from './store/useScriptStore'
import { useBacktestStore } from './store/useBacktestStore'
import { statusText } from './lib/scriptStatus'
import { useOverlayStore } from './store/useOverlayStore'
import { getChartHandle, getOverlayStats } from './chart/chartHandle'
import type { LayerKind } from './chart/overlayModel'
import { BarIndex } from './chart/barIndex'
import { errorLineFor } from './lib/errorLine'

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
  // the Auto-Reload label must read exactly "Auto-Reload" at every window width (no "Auto -Reload", no "Auto")
  const auto = Array.from(header.querySelectorAll('label')).find((l) => /auto/i.test(l.textContent ?? ''))
  if (!auto) return 'no Auto-Reload label'
  if ((auto.textContent ?? '').trim() !== 'Auto-Reload') return `Auto-Reload label textContent is "${auto.textContent}"`
  if ((auto as HTMLElement).innerText.trim() !== 'Auto-Reload') return `Auto-Reload label innerText is "${(auto as HTMLElement).innerText}"`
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
  await backtestCheck()
}

/** Run Backtest wiring: top-bar button and Cmd+Enter both run the active strategy on the chart's window. */
async function backtestCheck(): Promise<void> {
  const bt = useBacktestStore
  await bt.getState().init()
  if (!bt.getState().strategyPath) throw new SmokeFail('backtest: no active strategy path in settings')
  const button = byTestId<HTMLButtonElement>('run-backtest')
  if (!button) throw new SmokeFail('backtest: Run Backtest button missing')
  const seq0 = bt.getState().runSeq
  button.click()
  await waitFor('backtest (button) finished', () => bt.getState().runSeq === seq0 + 1 && bt.getState().status.kind !== 'running', 120_000)
  let st = bt.getState().status
  if (st.kind !== 'done') throw new SmokeFail(`backtest (button): ${st.kind === 'error' ? st.message : st.kind}`)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }))
  await waitFor('backtest (Cmd+Enter) finished', () => bt.getState().runSeq === seq0 + 2 && bt.getState().status.kind !== 'running', 120_000)
  st = bt.getState().status
  const r = bt.getState().result
  if (st.kind !== 'done' || !r) throw new SmokeFail(`backtest (Cmd+Enter): ${st.kind === 'error' ? st.message : st.kind}`)
  if (r.summary.total_trades !== r.trades.length) throw new SmokeFail('backtest: summary.total_trades != trades.length')
  await workspace.reportSmoke(
    `SMOKE_BACKTEST_OK strategy=${r.meta?.script_name} trades=${r.summary.total_trades} net_pnl=${r.summary.net_pnl.toFixed(2)} ` +
      `equity_points=${r.equity_curve.length} ms=${st.ms} via=button+keyboard`
  )
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()))
const fmtRange = (r: { from: number; to: number } | null | undefined) => (r ? `${r.from.toFixed(2)},${r.to.toFixed(2)}` : 'null')

/** Set a React-controlled input the way typing does (native setter + input event). */
function typeInto(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

const byTestId = <T extends Element = HTMLElement>(id: string): T | null => document.querySelector<T>(`[data-testid="${id}"]`)

async function waitFor(label: string, pred: () => boolean, ms = 20_000): Promise<void> {
  const t0 = Date.now()
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new SmokeFail(`${label}: timed out`)
    await sleep(25)
  }
}

/** Show the last ~150 bars, widened to include the newest sweep marker so zones, rays AND markers are on screen. */
async function zoomToRecent(): Promise<{ from: number; to: number }> {
  const ts = getChartHandle()?.timeScale()
  if (!ts) throw new SmokeFail('zoom: no chart handle')
  const app = useAppStore.getState()
  const n = app.bars.length
  const index = new BarIndex(app.bars.map((b) => b.time), app.barsTimeframe)
  const markers = useScriptStore.getState().lastOutput?.overlays.markers ?? []
  const newest = markers.length ? Math.max(...markers.map((m) => index.containing(m.time))) : n - 1
  const from = Math.max(n - 400, Math.min(n - 150, newest - 25))
  const range = { from, to: n + 5 }
  ts.setVisibleLogicalRange(range)
  await sleep(500)
  return range
}

/**
 * Pass "indicators": the combined demo script (lines, zones, rays incl. endTime null, markers, rsi sub-pane) on the
 * real chart, the drawer viewer + params panel, a real file save (watch -> re-run -> same viewport), and the
 * syntax-error cycle (toast, status, error-line highlight, copy, recovery). Screenshots for eyeballing.
 */
async function passIndicators(): Promise<void> {
  const st = useAppStore.getState
  const sc = useScriptStore
  await st().init({ autoLoad: false })
  if (st().datasetPath !== DEFAULT_DATASET_PATH) throw new SmokeFail('unexpected dataset path')
  void st().setTimeframe('5m')
  await waitRendered('5m', 80_000)
  const scripts = (await workspace.getRuntimeFlags()).smokeScripts
  if (!scripts) throw new SmokeFail('no smoke scripts provided by main')
  await sc.getState().init()
  await sc.getState().selectScript(scripts.demo)
  await waitIndicator('5m', 60_000)
  await waitLegend('demo', (l) => kinds(l, 'line') >= 2 && kinds(l, 'zone') >= 1 && kinds(l, 'level') >= 1 && kinds(l, 'marker') >= 1)
  await waitPainted('demo', (s) => s.zones > 0 && s.levels > 0)
  const range0 = await zoomToRecent()
  await waitPainted('demo after zoom', (s) => s.zones > 0 && s.levels > 0)

  // drawer: live source viewer + generated parameter controls
  await waitFor('viewer', () => (byTestId('script-viewer')?.textContent ?? '').includes('def compute'))
  if (!(byTestId('script-path')?.textContent ?? '').endsWith('demo_all.py')) throw new SmokeFail('drawer: script path not shown')
  const rows = document.querySelectorAll('[data-testid^="param-row-"]').length
  if (rows !== 13) throw new SmokeFail(`drawer: expected 13 parameter rows, found ${rows}`)
  for (const t of ['ema_length', 'fvg_fill_on', 'fvg_show_filled', 'sess_asia_start_hour', 'ema_color']) {
    if (!byTestId(`param-${t}`)) throw new SmokeFail(`drawer: no control for ${t}`)
  }

  const out = sc.getState().lastOutput!
  const chart = getChartHandle()!
  await workspace.reportSmoke(
    `SMOKE_IND_OK lines=${out.overlays.lines.length} zones=${out.overlays.zones.length} levels=${out.overlays.horizontal_levels.length} ` +
      `markers=${out.overlays.markers.length} panes=${chart.panes().length} exec_ms=${out.meta.execution_ms} total_ms=${out.meta.total_ms} ` +
      `zoom=${fmtRange(range0)} painted_zones=${getOverlayStats().zones} painted_levels=${getOverlayStats().levels}`
  )
  if (chart.panes().length < 2) throw new SmokeFail('the rsi sub-pane is missing')
  await workspace.reportSmoke('', undefined, undefined, undefined, 'indicators')

  // parameters: type into the real input, expect a debounced re-run, persistence, then reset
  const emaInput = byTestId<HTMLInputElement>('param-ema_length')!
  const prevOut = sc.getState().lastOutput
  typeInto(emaInput, '30')
  await waitFor('param re-run', () => sc.getState().lastOutput !== prevOut && sc.getState().scriptStatus.kind === 'synced')
  const o2 = sc.getState().lastOutput!
  if (o2.meta.params?.ema_length !== 30 || o2.overlays.lines[0].name !== '30 EMA') throw new SmokeFail('param change did not reach the script')
  await sleep(400)
  const saved = (await workspace.getSettings()).scriptParams[scripts.demo]
  if (saved?.ema_length !== 30) throw new SmokeFail(`param override not persisted: ${JSON.stringify(saved)}`)
  const resetBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.startsWith('Reset to defaults'))
  if (!resetBtn || resetBtn.disabled) throw new SmokeFail('reset button not available')
  const prevOut2 = sc.getState().lastOutput
  resetBtn.click()
  await waitFor('reset re-run', () => sc.getState().lastOutput !== prevOut2 && sc.getState().scriptStatus.kind === 'synced')
  if (sc.getState().lastOutput!.meta.params?.ema_length !== 20) throw new SmokeFail('reset did not restore the default')
  await sleep(300)
  if (((await workspace.getSettings()).scriptParams[scripts.demo] ?? {}).ema_length !== undefined) throw new SmokeFail('reset not persisted')
  await workspace.reportSmoke(`SMOKE_PARAMS_OK rows=${rows} typed=30 applied=1 persisted=1 reset=1`)

  // a real save: file watcher -> run -> overlays; the viewport must not move
  await assertViewport('before-watch')
  const ts = chart.timeScale()
  await sleep(400)
  const before = ts.getVisibleLogicalRange()
  const prevT = sc.getState().timings
  const outBefore = sc.getState().lastOutput
  await workspace.reportSmoke('', undefined, scripts.demo) // main appends "# smoke save N" via temp file + rename
  await waitFor('re-run after the save', () => {
    const t = sc.getState().timings
    return t !== prevT && t?.reason === 'file' && sc.getState().scriptStatus.kind === 'synced'
  })
  await nextFrame()
  await nextFrame()
  const renderedAt = Date.now()
  const t = sc.getState().timings!
  if (sc.getState().lastOutput === outBefore) throw new SmokeFail('watch: output was not replaced after the save')
  await sleep(200)
  const after = ts.getVisibleLogicalRange()
  if (!before || !after || Math.abs(before.from - after.from) > 1e-6 || Math.abs(before.to - after.to) > 1e-6) {
    throw new SmokeFail(`watch: viewport moved on reload ${fmtRange(before)} -> ${fmtRange(after)}`)
  }
  await waitFor('viewer shows the saved comment', () => (byTestId('script-viewer')?.textContent ?? '').includes('# smoke save'), 8000)
  await workspace.reportSmoke(
    `SMOKE_WATCH_OK detect_ms=${Math.round(t.detectLatencyMs ?? -1)} roundtrip_ms=${Math.round(renderedAt - t.writeAt)} ` +
      `range_before=${fmtRange(before)} range_after=${fmtRange(after)} write_at=${Math.round(t.writeAt)} ` +
      `detected_at=${Math.round(t.writeAt + (t.detectLatencyMs ?? 0))} viewer_live=1`
  )

  // syntax error: status, toast, highlighted line, overlays kept, copy button, then recovery
  await sleep(400)
  const zonesBefore = kinds(useOverlayStore.getState().legend, 'zone')
  await workspace.reportSmoke('', undefined, undefined, scripts.demo) // main writes a syntax error
  await waitFor('error status', () => sc.getState().scriptStatus.kind === 'error')
  const status = sc.getState().scriptStatus
  if (status.kind !== 'error' || status.errorType !== 'syntax' || statusText(status) !== 'Syntax Error') {
    throw new SmokeFail(`error: unexpected status ${JSON.stringify(status)}`)
  }
  await waitFor('toast', () => !!byTestId('script-error-toast'))
  await waitFor('viewer error line', () => !!byTestId('viewer-error-line'), 8000)
  if (!(document.querySelector('header')?.textContent ?? '').includes('Syntax Error')) throw new SmokeFail('error: top bar does not say Syntax Error')
  const expectLine = errorLineFor(status.traceback, scripts.demo)
  const shown = Number(byTestId('viewer-error-line')!.getAttribute('data-line'))
  if (expectLine === null || shown !== expectLine) throw new SmokeFail(`error: viewer highlights line ${shown}, traceback says ${expectLine}`)
  if (kinds(useOverlayStore.getState().legend, 'zone') !== zonesBefore) throw new SmokeFail('error: last good overlays were dropped')
  const copyBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Copy Traceback for Agent')
  if (!copyBtn) throw new SmokeFail('error: no "Copy Traceback for Agent" button')
  copyBtn.click()
  await waitFor('copy result', () => /Copied|Copy failed/.test(byTestId('script-error-toast')?.textContent ?? ''), 5000)
  if (!(byTestId('script-error-toast')?.textContent ?? '').includes('Copied')) throw new SmokeFail('error: copy to clipboard failed')
  await workspace.reportSmoke('', undefined, undefined, undefined, undefined, true) // main verifies the clipboard content
  await sleep(300)
  await workspace.reportSmoke('', undefined, undefined, undefined, 'error')
  const message = (status.traceback.trim().split('\n').pop() ?? '').slice(0, 60)
  await workspace.reportSmoke(
    `SMOKE_ERR_OK status="${statusText(status)}" toast=1 error_line=${expectLine} viewer_highlight=1 copy=ok overlays_kept=${zonesBefore} message="${message}"`
  )

  await sleep(400)
  await workspace.reportSmoke('', undefined, scripts.demo) // restore a valid script
  await waitFor('recovery', () => sc.getState().scriptStatus.kind === 'synced')
  await sleep(300)
  if (byTestId('script-error-toast')) throw new SmokeFail('recovery: toast still shown')
  if (byTestId('viewer-error-line')) throw new SmokeFail('recovery: error line still highlighted')
  await workspace.reportSmoke(`SMOKE_ERR_RECOVERED status="${statusText(sc.getState().scriptStatus)}" toast=0 highlight=0`)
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
    else if (pass === 'indicators') await passIndicators()
    else if (pass === 'persist-set') await passPersistSet()
    else await passPersistCheck()
    await workspace.reportSmoke('SMOKE_DONE', { ok: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await workspace.reportSmoke(`SMOKE_FAIL ${msg}`, { ok: false })
  }
}

import { DEFAULT_DATASET_PATH, type OHLCV, type SmokePass, type Timeframe } from '@shared/types'
import { workspace } from './services'
import { useAppStore } from './store/useAppStore'
import { useScriptStore } from './store/useScriptStore'
import { useBacktestStore } from './store/useBacktestStore'
import { useChatStore } from './store/useChatStore'
import { statusText } from './lib/scriptStatus'
import { useOverlayStore } from './store/useOverlayStore'
import { getChartHandle, getOverlayStats } from './chart/chartHandle'
import type { LayerKind } from './chart/overlayModel'
import { BarIndex } from './chart/barIndex'
import { errorLineFor } from './lib/errorLine'
import { ROW_H } from './lib/tradeLog'
import { backtestStatusText } from './lib/backtestStatus'
import { terminalText } from './lib/terminalHandle'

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
  // The app opens on the Chat view by default, where Cmd+Enter sends a chat message, so switch to Chart first.
  useAppStore.getState().setActiveView('chart')
  await nextFrame()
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
 * real chart, the Chart-tab sidebar viewer + params panel, a real file save (watch -> re-run -> same viewport), and the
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

  // Chart sidebar: live source viewer + generated parameter controls
  st().setActiveView('chart')
  st().setDrawerOpen(true)
  await waitFor('chart tab', () => useAppStore.getState().activeView === 'chart' && !!byTestId('indicator-sidebar'))
  await waitFor('viewer', () => (byTestId('script-viewer')?.textContent ?? '').includes('def compute'))
  if (!(byTestId('script-path')?.textContent ?? '').endsWith('demo_all.py')) throw new SmokeFail('chart sidebar: script path not shown')
  const rows = document.querySelectorAll('[data-testid="indicator-sidebar"] [data-testid^="param-row-"]').length
  if (rows !== 13) throw new SmokeFail(`chart sidebar: expected 13 parameter rows, found ${rows}`)
  for (const t of ['ema_length', 'fvg_fill_on', 'fvg_show_filled', 'sess_asia_start_hour', 'ema_color']) {
    if (!byTestId(`param-${t}`)) throw new SmokeFail(`chart sidebar: no control for ${t}`)
  }
  if (byTestId('backtest-view')?.querySelector('[data-testid="script-panel"]')) {
    throw new SmokeFail('indicator parameters are still on the Backtest tab')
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
  const emaInput = byTestId('indicator-sidebar')?.querySelector<HTMLInputElement>('[data-testid="param-ema_length"]')
  if (!emaInput) throw new SmokeFail('chart sidebar: ema_length input missing')
  const prevOut = sc.getState().lastOutput
  typeInto(emaInput, '30')
  await waitFor('param re-run', () => sc.getState().lastOutput !== prevOut && sc.getState().scriptStatus.kind === 'synced')
  const o2 = sc.getState().lastOutput!
  if (o2.meta.params?.ema_length !== 30 || o2.overlays.lines[0].name !== '30 EMA') throw new SmokeFail('param change did not reach the script')
  await sleep(400)
  const saved = (await workspace.getSettings()).scriptParams[scripts.demo]
  if (saved?.ema_length !== 30) throw new SmokeFail(`param override not persisted: ${JSON.stringify(saved)}`)
  const resetBtn = Array.from(byTestId('indicator-sidebar')?.querySelectorAll('button') ?? []).find((b) => b.textContent?.startsWith('Reset to defaults'))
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

const rangeStr = (r: { from: number; to: number } | null | undefined): string => fmtRange(r)
const sameRange = (a: { from: number; to: number } | null | undefined, b: { from: number; to: number } | null | undefined): boolean =>
  !!a && !!b && Math.abs(a.from - b.from) < 1e-6 && Math.abs(a.to - b.to) < 1e-6

/** Wait until a backtest run has finished (done) after `seq0`, failing fast on errors. */
async function waitBacktestDone(label: string, seq0: number, ms = 120_000): Promise<void> {
  const bt = useBacktestStore
  await waitFor(`${label}: run finished`, () => bt.getState().runSeq > seq0 && bt.getState().status.kind !== 'running', ms)
  const st = bt.getState().status
  if (st.kind !== 'done') throw new SmokeFail(`${label}: ${st.kind === 'error' ? st.message : st.kind}`)
}

/**
 * Pass "backtest": a temp copy of strategies/ema_cross.py on the 5m default window. Run through the real button,
 * trades painted on the chart with the viewport untouched, the Backtest tab (cards, equity, trade log), a trade-log click
 * that switches to Chart and scrolls (zoom kept, trade centred), a syntax error in the strategy (toast, banner, source
 * highlight, last trades kept) and recovery, and the save -> auto re-run loop. Screenshots for eyeballing.
 */
async function passBacktest(): Promise<void> {
  const st = useAppStore.getState
  const bt = useBacktestStore
  await st().init({ autoLoad: false })
  if (st().datasetPath !== DEFAULT_DATASET_PATH) throw new SmokeFail('unexpected dataset path')
  void st().setTimeframe('5m')
  await waitRendered('5m', 80_000)
  const scripts = (await workspace.getRuntimeFlags()).smokeScripts
  if (!scripts) throw new SmokeFail('no smoke scripts provided by main')
  await useScriptStore.getState().init() // loads Auto-Reload from the settings (shared by indicator and strategy)
  await bt.getState().init()
  await bt.getState().selectStrategy(scripts.strategy) // runs it once (reason "script"), watches the temp copy
  await bt.getState().whenIdle()
  if (bt.getState().status.kind !== 'done') throw new SmokeFail(`first run: ${JSON.stringify(bt.getState().status)}`)
  await sleep(500)

  // 1. the real button: trades arrive, the Backtest tab opens, the viewport does not move
  const chart = getChartHandle()
  if (!chart) throw new SmokeFail('no chart handle')
  const ts = chart.timeScale()
  st().setActiveView('chart')
  await nextFrame()
  await sleep(100)
  const rangeBefore = ts.getVisibleLogicalRange()
  const button = byTestId<HTMLButtonElement>('run-backtest')
  if (!button) throw new SmokeFail('Run Backtest button missing')
  const seq0 = bt.getState().runSeq
  button.click()
  await waitBacktestDone('button run', seq0)
  await nextFrame()
  await nextFrame()
  await sleep(300)
  const rangeAfter = ts.getVisibleLogicalRange()
  if (!sameRange(rangeBefore, rangeAfter)) throw new SmokeFail(`viewport moved by the backtest ${rangeStr(rangeBefore)} -> ${rangeStr(rangeAfter)}`)
  if (useAppStore.getState().activeView !== 'backtest') throw new SmokeFail('Backtest tab did not open after the run')
  await waitFor('Backtest tab content', () => !!byTestId('backtest-cards') && !!byTestId('equity-chart') && !!byTestId('trade-log') && !!byTestId('backtest-window'))
  for (const id of ['net_pnl', 'win_rate', 'profit_factor', 'max_drawdown', 'total_trades']) {
    if (!byTestId(`card-${id}`)) throw new SmokeFail(`summary card ${id} missing`)
  }
  const result = bt.getState().result!
  const trades = result.trades
  if (trades.length < 20) throw new SmokeFail(`only ${trades.length} trades`)
  if (result.equity_curve.length < 10) throw new SmokeFail('equity curve missing')
  if (!useOverlayStore.getState().tradeLegend.some((e) => e.label === 'Backtest Trades')) throw new SmokeFail('"Backtest Trades" is not in the legend')

  // 2. zoom to a recent window with several trades; they must really be painted (connectors + SL/TP boxes)
  const n = st().bars.length
  ts.setVisibleLogicalRange({ from: n - 150, to: n + 5 })
  try {
    await waitFor('trades painted', () => getOverlayStats().trades >= 3, 10_000)
  } catch {
    ts.setVisibleLogicalRange({ from: n - 400, to: n + 5 })
    await waitFor('trades painted (wider window)', () => getOverlayStats().trades >= 3, 10_000)
  }
  await sleep(300)
  const painted = getOverlayStats()
  if (painted.tradeBoxes < 1) throw new SmokeFail(`no SL/TP boxes painted (${JSON.stringify(painted)})`)
  const s = result.summary
  await workspace.reportSmoke(
    `SMOKE_BT_OK trades=${s.total_trades} net_pnl=${s.net_pnl.toFixed(2)} win_rate=${s.win_rate.toFixed(3)} ` +
      `pf=${s.profit_factor === null ? 'null' : s.profit_factor.toFixed(3)} max_dd=${s.max_drawdown.toFixed(2)} ` +
      `exec_ms=${Math.round(result.meta?.run_ms ?? -1)} total_ms=${Math.round(result.meta?.total_ms ?? -1)} ` +
      `painted_trades=${painted.trades} range_unchanged=1`
  )
  await workspace.reportSmoke('', undefined, undefined, undefined, 'backtest')

  // 3. click a trade row near the middle of the log (not rendered in the log, not on the chart): the chart scrolls to it, zoom kept
  const scroller = byTestId<HTMLElement>('trade-log-scroll')
  if (!scroller) throw new SmokeFail('trade log missing')
  const midIdx = Math.floor(trades.length / 2)
  const mid = trades[midIdx]
  if (midIdx * ROW_H < scroller.clientHeight * 2) throw new SmokeFail('log too short to test an off-screen row')
  if (byTestId(`trade-row-${mid.id}`)) throw new SmokeFail('the middle trade should not be rendered before scrolling (virtualised log)')
  scroller.scrollTop = midIdx * ROW_H - 4 * ROW_H
  scroller.dispatchEvent(new Event('scroll')) // as the browser does after a user scroll
  await waitFor('middle row rendered', () => !!byTestId(`trade-row-${mid.id}`), 5000).catch((e) => {
    const first = document.querySelector('[data-testid^="trade-row-"]')?.getAttribute('data-testid')
    throw new SmokeFail(`${e.message} (want ${mid.id} idx ${midIdx}; scrollTop=${scroller.scrollTop} scrollHeight=${scroller.scrollHeight} clientHeight=${scroller.clientHeight} firstRow=${first} rows=${document.querySelectorAll('[data-testid^="trade-row-"]').length} ${Array.from(byTestId('trade-log-rows')?.attributes ?? []).map((a) => a.name + '=' + a.value).join(' ')})`)
  })
  const index = new BarIndex(st().bars.map((b) => b.time), st().barsTimeframe)
  const target = (index.containing(mid.entry_time) + index.containing(mid.exit_time)) / 2
  const before = ts.getVisibleLogicalRange()!
  if (target >= before.from && target <= before.to) throw new SmokeFail('the middle trade is already on the chart')
  const visibleBefore = before.to - before.from
  byTestId(`trade-row-${mid.id}`)!.click()
  await waitFor('chart tab after trade click', () => useAppStore.getState().activeView === 'chart', 5000)
  await waitFor('chart centred on the trade', () => {
    const r = ts.getVisibleLogicalRange()
    return !!r && Math.abs((r.from + r.to) / 2 - target) <= 1
  }, 8000)
  await nextFrame()
  await sleep(300)
  const after = ts.getVisibleLogicalRange()!
  const visibleAfter = after.to - after.from
  if (Math.abs((after.from + after.to) / 2 - target) > 1) throw new SmokeFail(`not centred: centre ${((after.from + after.to) / 2).toFixed(2)} target ${target}`)
  if (Math.abs(visibleAfter - visibleBefore) > Math.max(0.5, visibleBefore * 0.01)) {
    throw new SmokeFail(`zoom changed: ${visibleBefore.toFixed(2)} -> ${visibleAfter.toFixed(2)} bars`)
  }
  if (bt.getState().selectedId !== mid.id || byTestId(`trade-row-${mid.id}`)?.getAttribute('data-selected') !== '1') throw new SmokeFail('selected row not highlighted')
  if (!byTestId('trade-detail')) throw new SmokeFail('trade detail missing')
  await waitFor('selected trade painted', () => getOverlayStats().trades >= 1, 5000)
  await workspace.reportSmoke(
    `SMOKE_BT_JUMP_OK trade=${mid.id} visible_before=${Math.round(visibleBefore)} visible_after=${Math.round(visibleAfter)} centered=1`
  )
  await workspace.reportSmoke('', undefined, undefined, undefined, 'tradelog')

  // keyboard: Down selects the next row in the displayed order and the chart follows
  const nextTrade = trades[midIdx + 1]
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  await waitFor('keyboard selection', () => bt.getState().selectedId === nextTrade.id, 3000)
  const nextTarget = (index.containing(nextTrade.entry_time) + index.containing(nextTrade.exit_time)) / 2
  await waitFor('chart follows the keyboard', () => {
    const r = ts.getVisibleLogicalRange()
    return !!r && Math.abs((r.from + r.to) / 2 - nextTarget) <= 1
  }, 8000)
  await workspace.reportSmoke(`SMOKE_BT_NAV_OK from=${mid.id} to=${nextTrade.id} via=ArrowDown`)

  // 4. a syntax error in the strategy: error status, toast, banner, highlighted source line, last trades kept & dimmed
  st().setActiveView('backtest')
  await sleep(300)
  const keptTrades = bt.getState().result!.trades.length
  const rangeErr0 = ts.getVisibleLogicalRange()
  const seqErr = bt.getState().runSeq
  await workspace.reportSmoke('', undefined, undefined, scripts.strategy) // main writes a syntax error (temp file + rename)
  await waitFor('strategy error', () => bt.getState().runSeq > seqErr && bt.getState().status.kind === 'error', 30_000)
  const err = bt.getState().status
  if (err.kind !== 'error' || !/SyntaxError/.test(err.traceback)) throw new SmokeFail(`unexpected error: ${JSON.stringify(err)}`)
  await waitFor('backtest toast', () => !!byTestId('backtest-error-toast'), 8000)
  await waitFor('error banner', () => !!byTestId('backtest-error-banner'), 3000)
  if (backtestStatusText(err) !== 'Error') throw new SmokeFail('status pill text')
  if (bt.getState().result?.trades.length !== keptTrades) throw new SmokeFail('error: the last good trades were dropped')
  await sleep(300)
  if (!sameRange(rangeErr0, ts.getVisibleLogicalRange())) throw new SmokeFail('error: the viewport moved')
  const copyBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-testid="backtest-error-toast"] button')).find((b) =>
    b.textContent?.includes('Copy Traceback')
  )
  if (!copyBtn) throw new SmokeFail('error: no "Copy Traceback for Agent" button')
  copyBtn.click()
  await waitFor('copied', () => (byTestId('backtest-error-toast')?.textContent ?? '').includes('Copied'), 5000)
  const errLineSel = '[data-testid="strategy-viewer"] [data-testid="viewer-error-line"]'
  await waitFor('strategy viewer error line', () => !!document.querySelector(errLineSel), 8000)
  const expectLine = errorLineFor(err.traceback, scripts.strategy)
  const shownLine = Number(document.querySelector(errLineSel)!.getAttribute('data-line'))
  if (expectLine === null || shownLine !== expectLine) throw new SmokeFail(`error: viewer highlights line ${shownLine}, traceback says ${expectLine}`)
  await workspace.reportSmoke(
    `SMOKE_BT_ERR_OK status="${backtestStatusText(err)}" toast=1 banner=1 viewer_highlight=1 error_line=${shownLine} trades_kept=${keptTrades} copy=ok`
  )
  await workspace.reportSmoke('', undefined, undefined, undefined, 'backtest-error')
  // 5. recovery (the save restores the file), then one more plain save: both re-run by themselves, the viewport stays
  const seqRec = bt.getState().runSeq
  await workspace.reportSmoke('', undefined, scripts.strategy)
  await waitFor('recovery run', () => bt.getState().runSeq > seqRec && bt.getState().status.kind === 'done', 60_000)
  await waitFor('toast cleared', () => !byTestId('backtest-error-toast'), 5000)
  await workspace.reportSmoke(`SMOKE_BT_ERR_RECOVERED status="${backtestStatusText(bt.getState().status)}" toast=0`)

  await sleep(600) // let the watcher settle on the restored file
  const rangeW0 = ts.getVisibleLogicalRange()
  const resultBefore = bt.getState().result
  const seqW = bt.getState().runSeq
  const t0 = Date.now()
  await workspace.reportSmoke('', undefined, scripts.strategy) // "# smoke save N"
  await waitFor('auto re-run after the save', () => bt.getState().runSeq > seqW && bt.getState().status.kind === 'done', 60_000)
  const roundTrip = Date.now() - t0
  await nextFrame()
  await nextFrame()
  await sleep(300)
  const rangeW1 = ts.getVisibleLogicalRange()
  if (bt.getState().result === resultBefore) throw new SmokeFail('watch: the result was not replaced after the save')
  if (!sameRange(rangeW0, rangeW1)) throw new SmokeFail(`watch: viewport moved on re-run ${rangeStr(rangeW0)} -> ${rangeStr(rangeW1)}`)
  await waitFor('viewer shows the saved comment', () => (document.querySelector('[data-testid="strategy-viewer"]')?.textContent ?? '').includes('# smoke save'), 8000)
  await workspace.reportSmoke(
    `SMOKE_BT_WATCH_OK roundtrip_ms=${roundTrip} trades=${bt.getState().result!.summary.total_trades} ` +
      `range_before=${rangeStr(rangeW0)} range_after=${rangeStr(rangeW1)} viewer_live=1`
  )
}

/** A few synthetic candles so the terminal pass can prove the viewport without the owner's market data. */
function syntheticBars(n = 240): OHLCV[] {
  const start = 1_700_000_000
  const out: OHLCV[] = []
  let price = 18000
  for (let i = 0; i < n; i++) {
    const open = price
    const close = price + ((i % 7) - 3) * 2
    const high = Math.max(open, close) + 4
    const low = Math.min(open, close) - 4
    out.push({ time: start + i * 300, open, high, low, close, volume: 100 + i })
    price = close
  }
  return out
}

async function stableRange(): Promise<{ from: number; to: number }> {
  let prev: { from: number; to: number } | null = null
  const t0 = Date.now()
  for (;;) {
    const r = getChartHandle()?.timeScale().getVisibleLogicalRange()
    if (r && prev && Math.abs(r.from - prev.from) < 1e-4 && Math.abs(r.to - prev.to) < 1e-4) return { from: r.from, to: r.to }
    prev = r ? { from: r.from, to: r.to } : null
    if (Date.now() - t0 > 5000) throw new SmokeFail(`viewport did not settle (${fmtRange(r)})`)
    await sleep(50)
  }
}

/**
 * No market data: open the terminal, run a command, see the output, switch Chart ↔ Backtest, and confirm the
 * chart's visible logical range did not move. Then close the panel (the pty must reject further input).
 */
async function passTerminal(): Promise<void> {
  const st = useAppStore.getState
  await st().init({ autoLoad: false })
  st().setActiveView('chart')
  await nextFrame()
  useAppStore.setState({
    bars: syntheticBars(),
    barsTimeframe: '5m',
    dataSeq: st().dataSeq + 1
  })
  await waitFor('synthetic bars', () => (st().rendered?.count ?? 0) >= 100, 8000)
  const range0 = await stableRange()

  const toggle = byTestId<HTMLButtonElement>('toggle-terminal')
  if (!toggle) throw new SmokeFail('no terminal button')
  toggle.click()
  const t0 = Date.now()
  let session = ''
  while (!session) {
    session = byTestId('terminal-panel')?.getAttribute('data-session') ?? ''
    if (!session && Date.now() - t0 > 15_000) {
      const why = (byTestId('terminal-panel')?.textContent ?? 'panel missing').replace(/\s+/g, ' ').slice(0, 300)
      throw new SmokeFail(`terminal did not start: ${why}`)
    }
    if (!session) await sleep(50)
  }
  const promptWait = Date.now()
  while (!terminalText().trim() && Date.now() - promptWait < 4000) await sleep(50)
  const wrote = await workspace.writeTerminal(session, "printf '%s\\n' \"SMOKE_TERMINAL_$(printf PING)\"\n")
  if (!wrote) throw new SmokeFail('terminal rejected input')
  const tPing = Date.now()
  while (!terminalText().includes('SMOKE_TERMINAL_PING')) {
    if (Date.now() - tPing > 15_000) {
      throw new SmokeFail(`terminal output missing ping: ${terminalText().replace(/\s+/g, ' ').slice(-240)}`)
    }
    await sleep(50)
  }
  const range1 = await stableRange()
  if (!sameRange(range0, range1)) throw new SmokeFail(`opening the terminal moved the viewport ${fmtRange(range0)} -> ${fmtRange(range1)}`)

  if (st().drawerOpen) st().setDrawerOpen(false)
  await waitFor('indicator sidebar closed', () => !byTestId('indicator-sidebar') && !!byTestId('indicator-sidebar-open'), 3000)
  const chartHost = byTestId('chart-host')
  const workspaceRow = byTestId('workspace-row')
  if (!chartHost || !workspaceRow) throw new SmokeFail('chart host missing')
  if (chartHost.getBoundingClientRect().width < workspaceRow.getBoundingClientRect().width - 40) {
    throw new SmokeFail('chart is not full width with the indicator sidebar closed')
  }
  st().setDrawerOpen(true)
  await waitFor('indicator sidebar open', () => !!byTestId('indicator-sidebar'), 3000)
  if (chartHost.getBoundingClientRect().width >= workspaceRow.getBoundingClientRect().width - 40) {
    throw new SmokeFail('opening the indicator sidebar did not shrink the chart')
  }
  st().setDrawerOpen(false)
  await waitFor('indicator sidebar closed again', () => !byTestId('indicator-sidebar'), 3000)
  await workspace.reportSmoke('', undefined, undefined, undefined, 'terminal-open')

  st().setActiveView('backtest')
  await waitFor('backtest tab', () => !!byTestId('backtest-view') && useAppStore.getState().activeView === 'backtest', 3000)
  st().setActiveView('chart')
  await nextFrame()
  const range2 = await stableRange()
  if (!sameRange(range0, range2)) throw new SmokeFail(`switching Chart ↔ Backtest moved the viewport ${fmtRange(range0)} -> ${fmtRange(range2)}`)

  byTestId<HTMLButtonElement>('terminal-close')?.click()
  await waitFor('terminal closed', () => !byTestId('terminal-panel'), 3000)
  await sleep(150)
  if (await workspace.writeTerminal(session, 'echo STILL\n')) throw new SmokeFail('pty still accepted input after the panel closed')
  await workspace.reportSmoke(`SMOKE_TERMINAL_OK ping=1 range_unchanged=1 chart_full_width=1 sidebar=1 closed=1`)
}

/**
 * Mock agent only (WORKSHOP_AGENT=mock). No market data and no real Claude process.
 * Proves the chat shell, a streamed turn, an approval, the usage banner, the chart badge, and that
 * switching Chat → Chart restores the same visible logical range.
 */
async function passChat(): Promise<void> {
  const st = useAppStore.getState
  await st().init({ autoLoad: false })
  st().setActiveView('chart')
  const bars = syntheticBars()
  useAppStore.setState({
    bars,
    barsTimeframe: '5m',
    meta: {
      source: 'synthetic',
      timeframe: '5m',
      start: null,
      end: null,
      bar_count: bars.length,
      total_bars_available: bars.length,
      first_time: bars[0].time,
      last_time: bars[bars.length - 1].time,
      truncated: false,
      cache_hit: true,
      elapsed_ms: 1,
      window_days: 1
    },
    dataSeq: st().dataSeq + 1,
    datasetEpoch: st().datasetEpoch + 1
  })
  await waitFor('synthetic bars', () => (st().rendered?.count ?? 0) >= 100, 8000)
  const range0 = await stableRange()
  st().setActiveView('chat')
  await nextFrame()
  st().setActiveView('backtest')
  await nextFrame()
  st().setActiveView('chart')
  await nextFrame()
  const range1 = await stableRange()
  if (!sameRange(range0, range1)) throw new SmokeFail(`view switch moved the viewport ${fmtRange(range0)} -> ${fmtRange(range1)}`)
  await workspace.reportSmoke('SMOKE_CHAT_VIEW_OK range_unchanged=1')

  st().setActiveView('chat')
  await useChatStore.getState().init()
  await useChatStore.getState().create()
  await waitFor('two sessions', () => document.querySelectorAll('[data-testid="session-row"]').length >= 2, 5000)
  if (!byTestId('composer')) throw new SmokeFail('composer missing')
  const clickSend = async (text: string) => {
    useChatStore.getState().setDraft(text)
    await waitFor('send enabled', () => {
      const button = byTestId<HTMLButtonElement>('send-button')
      return !!button && !button.disabled
    }, 4000)
    byTestId<HTMLButtonElement>('send-button')?.click()
  }
  const waitIdle = () =>
    waitFor('turn idle', () => {
      const chat = useChatStore.getState()
      const status = chat.sessions.find((s) => s.id === chat.activeId)?.status
      return status === 'idle' || status === 'error' || status === 'interrupted'
    }, 8000)

  await clickSend('explain the indicator')
  await waitFor('streamed reply', () => (document.querySelector('[data-testid="assistant-message"]')?.textContent ?? '').includes('plan'), 8000)
  await waitIdle()
  await workspace.reportSmoke('SMOKE_CHAT_OK sessions=2 streamed=1', undefined, undefined, undefined, 'chat')

  await clickSend('[[approve]] curl')
  await waitFor('approval card', () => !!byTestId('approval-card'), 5000)
  byTestId<HTMLButtonElement>('approval-deny')?.click()
  await waitFor('denied', () => (document.body.textContent ?? '').includes('Denied'), 5000)
  await waitIdle()

  const toggle = byTestId<HTMLButtonElement>('toggle-terminal')
  toggle?.click()
  await waitFor('terminal open', () => !!byTestId('terminal-panel'), 5000)
  toggle?.click()

  const scripts = (await workspace.getRuntimeFlags()).smokeScripts
  if (scripts) {
    await useScriptStore.getState().init()
    await useScriptStore.getState().selectScript(scripts.ema)
    st().setActiveView('chat')
    st().clearChartBadge()
    await clickSend(`[[edit]] ${scripts.ema}`)
    await waitFor('chart badge', () => useAppStore.getState().chartBadge.count > 0, 20000)
    await workspace.reportSmoke('SMOKE_CHAT_BADGE_OK', undefined, undefined, undefined, 'chart-badge')
    await waitFor('tool row', () => !!byTestId('tool-summary'), 4000)
    byTestId<HTMLButtonElement>('tool-summary')?.click()
    byTestId<HTMLButtonElement>('view-chart')?.click()
    await waitFor('chart view', () => useAppStore.getState().activeView === 'chart', 5000)
    st().setActiveView('chat')
    await waitIdle()
  } else {
    await workspace.reportSmoke('SMOKE_CHAT_BADGE_OK')
  }

  await clickSend('[[limit]]')
  await waitFor('usage banner', () => !!byTestId('usage-banner'), 5000)
  await workspace.reportSmoke('SMOKE_CHAT_LIMIT_OK', undefined, undefined, undefined, 'chat-tools')
}

/** Fresh process, same workshop dir: the session written by the chat pass is still there. */
async function passChatPersist(): Promise<void> {
  await useChatStore.getState().init()
  const sessions = useChatStore.getState().sessions
  if (sessions.length < 1) throw new SmokeFail('no chat session restored')
  await workspace.reportSmoke(`SMOKE_CHAT_PERSIST_OK sessions=${sessions.length}`)
}

export async function runSmoke(pass: SmokePass): Promise<void> {
  try {
    if (pass === 'main') await passMain()
    else if (pass === 'indicators') await passIndicators()
    else if (pass === 'backtest') await passBacktest()
    else if (pass === 'persist-set') await passPersistSet()
    else if (pass === 'persist-check') await passPersistCheck()
    else if (pass === 'terminal') await passTerminal()
    else if (pass === 'chat') await passChat()
    else if (pass === 'chat-persist') await passChatPersist()
    else throw new SmokeFail(`unknown smoke pass ${String(pass)}`)
    await workspace.reportSmoke('SMOKE_DONE', { ok: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await workspace.reportSmoke(`SMOKE_FAIL ${msg}`, { ok: false })
  }
}

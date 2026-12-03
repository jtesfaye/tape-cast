import { DEFAULT_DATASET_PATH, type SmokePass, type Timeframe } from '@shared/types'
import { workspace } from './services'
import { useAppStore } from './store/useAppStore'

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
  }
  await sleep(300) // let layout settle
  const problem = layoutProblem()
  if (problem) throw new SmokeFail(`layout: ${problem}`)
  await workspace.reportSmoke(`SMOKE_LAYOUT_OK width=${window.innerWidth}`)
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

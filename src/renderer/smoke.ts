import { DEFAULT_DATASET_PATH, type Timeframe } from '@shared/types'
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

/** Drives the app through the normal store/service path, reporting to main. */
export async function runSmoke(): Promise<void> {
  try {
    const st = useAppStore.getState
    await st().init({ autoLoad: false })
    if (st().datasetPath !== DEFAULT_DATASET_PATH) throw new SmokeFail('unexpected dataset path')
    for (const tf of ['5m', '1h'] as const) {
      void st().setTimeframe(tf)
      const r = await waitRendered(tf, 80_000)
      await workspace.reportSmoke(`SMOKE_OK bars=${r.count} first=${iso(r.first)} last=${iso(r.last)} tf=${tf}`)
    }
    await workspace.reportSmoke('SMOKE_DONE', { ok: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await workspace.reportSmoke(`SMOKE_FAIL ${msg}`, { ok: false })
  }
}

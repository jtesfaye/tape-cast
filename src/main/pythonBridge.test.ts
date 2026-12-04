import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PythonBridge } from './pythonBridge'

const mk = (python: string | null) =>
  new PythonBridge({
    repoRoot: process.cwd(),
    tempDir: join(mkdtempSync(join(tmpdir(), 'wk-pb-')), 'tmp'),
    getPythonPath: () => python,
    onProgress: () => undefined
  })

describe('PythonBridge (data loads)', () => {
  it('reports a missing dataset as SOURCE_NOT_FOUND without spawning anything', async () => {
    const r = await mk('/definitely/not/python').loadMarketData('/no/such/dataset', '5m', {})
    expect(r).toMatchObject({ ok: false, error: { code: 'SOURCE_NOT_FOUND' } })
    const i = await mk('/definitely/not/python').getDatasetInfo('/no/such/dataset')
    expect(i).toMatchObject({ ok: false, error: { code: 'SOURCE_NOT_FOUND' } })
  })

  it('reports a missing interpreter as SPAWN_FAILED', async () => {
    const r = await mk('/definitely/not/python').loadMarketData(tmpdir(), '5m', {})
    expect(r).toMatchObject({ ok: false, error: { code: 'SPAWN_FAILED' } })
  })
})

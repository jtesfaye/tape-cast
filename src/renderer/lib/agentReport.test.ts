import { describe, expect, it } from 'vitest'
import { errorHeadline, formatAgentReport } from './agentReport'

const TB = `Traceback (most recent call last):
  File "/repo/python/workshop/indicators/runner.py", line 120, in run_on_frame
    result = compute(df, params)
  File "/repo/indicators/ema.py", line 14, in compute
    raise ValueError("bad length")
ValueError: bad length
`

describe('formatAgentReport (what "Copy Traceback for Agent" puts on the clipboard)', () => {
  const text = formatAgentReport({
    scriptPath: '/repo/indicators/ema.py',
    timeframe: '5m',
    datasetPath: '/data/NQ',
    params: { length: 50, color: '#fff' },
    traceback: TB,
    now: new Date('2026-12-04T10:00:00Z')
  })

  it('includes script path, timeframe, dataset, parameters and the full traceback', () => {
    expect(text).toContain('Script: /repo/indicators/ema.py')
    expect(text).toContain('Timeframe: 5m')
    expect(text).toContain('Dataset: /data/NQ')
    expect(text).toContain('Parameters: {"length":50,"color":"#fff"}')
    expect(text).toContain('Time: 2026-12-04T10:00:00.000Z')
    expect(text).toContain(TB.trim())
    expect(text).toContain('File "/repo/indicators/ema.py", line 14, in compute') // the user's file/line survives
  })

  it('points the agent at the output contract', () => {
    expect(text).toContain('compute(df, params)')
    expect(text).toContain('indicators/README.md')
  })

  it('copes with missing context', () => {
    const t = formatAgentReport({ scriptPath: null, timeframe: null, params: {}, traceback: 'Boom\n' })
    expect(t).toContain('Script: (none)')
    expect(t).toContain('Timeframe: (unknown)')
    expect(t).not.toContain('Dataset:')
    expect(t.trim().endsWith('Boom')).toBe(true)
  })
})

describe('errorHeadline', () => {
  it('is the last line of the traceback', () => {
    expect(errorHeadline(TB)).toBe('ValueError: bad length')
    expect(errorHeadline('SyntaxError: invalid syntax\n\n')).toBe('SyntaxError: invalid syntax')
    expect(errorHeadline('')).toBe('')
  })
})

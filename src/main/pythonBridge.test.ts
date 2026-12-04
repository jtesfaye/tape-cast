import { describe, expect, it } from 'vitest'
import { indicatorRunArgs } from './pythonBridge'

describe('indicatorRunArgs', () => {
  it('builds an argv array (no shell string): paths with spaces and JSON stay single arguments', () => {
    const args = indicatorRunArgs(
      {
        scriptPath: '/my repo/indicators/ema.py',
        source: '/Volumes/My Passport/data dir',
        timeframe: '5m',
        start: 1000,
        end: 2000,
        maxBars: 5000,
        params: { length: 50, color: '#fff', flag: true }
      },
      '/tmp/out file.json'
    )
    expect(args).toEqual([
      'indicator', 'run',
      '--script', '/my repo/indicators/ema.py',
      '--source', '/Volumes/My Passport/data dir',
      '--timeframe', '5m',
      '--max-bars', '5000',
      '--params-json', '{"length":50,"color":"#fff","flag":true}',
      '--out', '/tmp/out file.json',
      '--start', '1000',
      '--end', '2000'
    ])
  })

  it('omits start/end when absent, defaults max bars and params', () => {
    const args = indicatorRunArgs(
      { scriptPath: '/s.py', source: '/d', timeframe: '1h', params: undefined as never },
      '/o.json'
    )
    expect(args).not.toContain('--start')
    expect(args).not.toContain('--end')
    expect(args[args.indexOf('--max-bars') + 1]).toBe('300000')
    expect(args[args.indexOf('--params-json') + 1]).toBe('{}')
  })
})

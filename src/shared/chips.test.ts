import { describe, expect, it } from 'vitest'
import { chipParts, chartChipText, lastErrorChipText, screenshotChipText, workshopContext } from './chips'

describe('context chips', () => {
  it('builds the exact workshop-context block from the enabled chips', () => {
    const chart = chartChipText({
      datasetName: 'NQ',
      timeframe: '5m',
      firstBar: 1_700_000_000,
      lastBar: 1_700_000_300,
      visibleFrom: 1_700_000_100,
      visibleTo: 1_700_000_300,
      lastPrice: 18000.25
    })
    const err = lastErrorChipText('Traceback: boom')
    const shot = screenshotChipText('/repo/.workshop/attachments/a.png')
    const parts = chipParts(
      { chart: true, script: false, lastRun: false, lastError: true, screenshot: true },
      { chart, script: 'ignored', lastError: err, screenshot: shot }
    )
    const block = workshopContext(parts)
    expect(block.startsWith('<workshop-context>\n')).toBe(true)
    expect(block).toContain(chart)
    expect(block).toContain('Traceback: boom')
    expect(block).toContain('/repo/.workshop/attachments/a.png')
    expect(block).not.toContain('ignored')
    expect(workshopContext([])).toBe('')
  })
})

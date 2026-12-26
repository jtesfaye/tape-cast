import { describe, expect, it } from 'vitest'
import { APP_VIEWS, isViewId } from './agent'

describe('top-level views', () => {
  it('lists Chat, Chart, Backtest, and Cluster (trade-embed) in cycle order', () => {
    expect([...APP_VIEWS]).toEqual(['chat', 'chart', 'backtest', 'trade-embed'])
  })

  it('accepts the Backtest view id and rejects unknown names', () => {
    expect(isViewId('backtest')).toBe(true)
    expect(isViewId('chart')).toBe(true)
    expect(isViewId('strategy-lab')).toBe(false)
    expect(isViewId('lab')).toBe(false)
  })
})

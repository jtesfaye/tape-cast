import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BacktestView } from './components/BacktestView'
import { TopBar } from './components/TopBar'
import { TradeEmbedView } from './components/tradeEmbed/TradeEmbedView'

const RENDERER = dirname(fileURLToPath(import.meta.url))

function src(rel: string): string {
  return readFileSync(join(RENDERER, rel), 'utf8')
}

describe('Backtest and Cluster fill the workspace', () => {
  it('keeps Chart, Backtest, and Cluster layers absolutely filling the main area', () => {
    const app = src('App.tsx')
    expect(app).toContain('data-testid="chart-layer"')
    expect(app).toContain('className="absolute inset-0 flex min-h-0 w-full"')
    expect(app).toContain('data-testid="backtest-layer"')
    expect(app).toContain('data-testid="trade-embed-layer"')
    expect(app).toMatch(/backtest-layer[\s\S]*absolute inset-0 z-10 flex min-h-0 w-full/)
    expect(app).toMatch(/trade-embed-layer[\s\S]*absolute inset-0 z-20 flex min-h-0 w-full|absolute inset-0 z-20 flex min-h-0 w-full[\s\S]*trade-embed-layer/)
  })

  it('stretches the Backtest workspace to the full overlay', () => {
    const html = renderToStaticMarkup(createElement(BacktestView))
    expect(html).toContain('data-testid="backtest-view"')
    expect(html).toMatch(/class="[^"]*\bw-full\b[^"]*"[^>]*data-testid="backtest-view"/)
    expect(html).toContain('data-testid="backtest-workspace"')
    expect(html).toContain('data-testid="backtest-scripts"')
    expect(html).toContain('data-testid="backtest-results-pane"')
    expect(html).toContain('Strategy &amp; Parameters')
    expect(html).not.toContain('data-testid="script-panel"')
    expect(html).not.toContain('Script &amp; Parameters')
  })

  it('puts the indicator sidebar on the Chart layer and keeps the chart mounted', () => {
    const app = src('App.tsx')
    expect(app).toContain('<IndicatorSidebar />')
    expect(app).toMatch(/chart-layer[\s\S]*<IndicatorSidebar \/>/)
    expect(app).toContain('data-testid="chart-layer"')
    expect(src('components/IndicatorSidebar.tsx')).toContain('data-testid="indicator-sidebar"')
    expect(src('components/BacktestView.tsx')).not.toContain('ScriptPanel')
    expect(src('components/BacktestView.tsx')).toContain('StrategyTab')
  })

  it('stretches the Cluster workspace to the full overlay', () => {
    const html = renderToStaticMarkup(createElement(TradeEmbedView))
    expect(html).toContain('data-testid="trade-embed-view"')
    expect(html).toMatch(/class="[^"]*\bw-full\b[^"]*"[^>]*data-testid="trade-embed-view"/)
    expect(html).toContain('data-testid="trade-embed-setup"')
  })
})

describe('Cluster tab label', () => {
  it('labels the top-level trade-embed tab Cluster and keeps the view id', () => {
    const html = renderToStaticMarkup(createElement(TopBar))
    expect(html).toContain('data-testid="view-trade-embed"')
    expect(html).toMatch(/data-testid="view-trade-embed"[^>]*>Cluster</)
    expect(html).toContain('title="Cluster"')
    expect(html).not.toContain('>Trade Embed<')
    expect(src('components/TopBar.tsx')).toContain("setView('trade-embed')")
  })
})

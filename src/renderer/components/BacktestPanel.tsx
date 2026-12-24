import { useEffect, useState } from 'react'
import { formatBacktestDataLine } from '@shared/customRange'
import type { BacktestResultPayload, ScriptEntry } from '@shared/types'
import { workspace } from '../services'
import { useAppStore } from '../store/useAppStore'
import { useBacktestStore, type BacktestSubTab } from '../store/useBacktestStore'
import { backtestDotClass, backtestStatusText } from '../lib/backtestStatus'
import { errorLineFor } from '../lib/errorLine'
import { extraStats, mainCards, usd0, type Tone } from '../lib/metrics'
import { formatStamp } from '../lib/format'
import { ParamsForm } from './ParamsPanel'
import { SourceViewer } from './ScriptViewer'
import { EquityChart } from './EquityChart'
import { TradeLog } from './TradeLog'
import { useTradeEmbedStore } from '../store/useTradeEmbedStore'

const TONE: Record<Tone, string> = { good: 'text-emerald-400', bad: 'text-red-400', neutral: 'text-fg' }

/** Status pill: Idle | Running… | Done 195ms | Error. */
export function BacktestStatusPill({ className = '' }: { className?: string }) {
  const status = useBacktestStore((s) => s.status)
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] ${status.kind === 'error' ? 'text-red-400' : 'text-muted'} ${className}`} data-testid="backtest-status" title={status.kind === 'error' ? status.message : undefined}>
      <span className={`h-2 w-2 shrink-0 rounded-full ${backtestDotClass(status)}`} />
      {backtestStatusText(status)}
    </span>
  )
}

function Cards({ r }: { r: BacktestResultPayload }) {
  const cards = mainCards(r.summary)
  const extras = extraStats(r.summary)
  return (
    <div className="shrink-0 px-3 pt-2" data-testid="backtest-cards">
      <div className="grid grid-cols-6 gap-1">
        {cards.map((c, i) => (
          <div key={c.id} className={`min-w-0 rounded border border-border bg-bg/50 px-2 py-1 ${i < 3 ? 'col-span-2' : 'col-span-3'}`} data-testid={`card-${c.id}`} title={c.sub ? `${c.label}: ${c.value} (${c.sub})` : `${c.label}: ${c.value}`}>
            <div className="truncate text-[9px] uppercase tracking-wide text-muted">{c.label}</div>
            <div className={`truncate text-[15px] font-semibold leading-tight tabular-nums ${TONE[c.tone]}`}>{c.value}</div>
            <div className="h-3 truncate text-[9px] text-muted">{c.sub ?? ''}</div>
          </div>
        ))}
      </div>
      <div className="mt-1.5 grid grid-cols-3 gap-x-3 gap-y-0.5 text-[10px]" data-testid="backtest-extras">
        {extras.map((e) => (
          <div key={e.label} className="flex min-w-0 justify-between gap-1">
            <span className="truncate text-muted">{e.label}</span>
            <span className={`shrink-0 tabular-nums ${TONE[e.tone]}`}>{e.value}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function RunInfo({ r }: { r: BacktestResultPayload }) {
  const cfg = useBacktestStore((s) => s.lastConfig)
  const strategyPath = useBacktestStore((s) => s.strategyPath)
  const tf = r.meta?.timeframe ?? cfg?.timeframe ?? '5m'
  const a = r.meta?.assumptions ?? {}
  const params = Object.entries(r.meta?.params ?? {})
  const num = (k: string): number | null => (typeof a[k] === 'number' ? (a[k] as number) : null)
  const contracts = num('contracts')
  const commission = num('commission_per_contract_round_turn')
  const slip = num('slippage_ticks_per_side')
  const tick = num('tick_size')
  const customRange = useBacktestStore((s) => s.lastCustomRange)
  const ms = r.meta?.run_ms
  const total = r.meta?.total_ms
  const row = (k: string, v: React.ReactNode) => (
    <div className="flex gap-2">
      <span className="w-14 shrink-0 text-muted">{k}</span>
      <span className="min-w-0 flex-1 break-words">{v}</span>
    </div>
  )
  return (
    <div className="shrink-0 px-3 pb-1 pt-2 text-[10px] leading-[1.55]" data-testid="backtest-info">
      {row('Strategy', `${r.meta?.script_name ?? strategyPath?.split('/').pop() ?? ''}${params.length ? ' · ' + params.map(([k, v]) => `${k}=${String(v)}`).join(' ') : ''}`)}
      {row(
        'Data',
        formatBacktestDataLine({
          timeframe: tf,
          custom: customRange,
          startText: formatStamp(r.summary.start_time ?? cfg?.start ?? null, tf),
          endText: formatStamp(r.summary.end_time ?? cfg?.end ?? null, tf),
          bars: r.meta?.bar_count ?? r.summary.bars ?? 0
        })
      )}
      {row('Costs', `${contracts ?? 1} ct · ${commission !== null ? `$${commission.toFixed(2)} RT` : ''} · ${slip !== null ? `${slip} tick${slip === 1 ? '' : 's'}${tick ? ` (${(slip * tick).toFixed(2)} pt)` : ''}/side` : ''}`)}
      {row('Runtime', ms !== undefined ? `${Math.round(ms)} ms run${total !== undefined ? ` · ${Math.round(total)} ms total` : ''}` : '—')}
    </div>
  )
}

function ChartStyle() {
  const win = useBacktestStore((s) => s.tradeWinColor)
  const loss = useBacktestStore((s) => s.tradeLossColor)
  const boxes = useBacktestStore((s) => s.showTradeBoxes)
  const setColors = useBacktestStore((s) => s.setTradeColors)
  const setBoxes = useBacktestStore((s) => s.setShowTradeBoxes)
  const color = 'h-4 w-5 cursor-pointer rounded border border-border bg-transparent p-0'
  return (
    <div className="flex shrink-0 items-center gap-3 border-t border-border px-3 py-1 text-[10px] text-muted" data-testid="trade-style">
      <span className="uppercase tracking-wide">On chart</span>
      <label className="flex items-center gap-1" title="Colour of winning trades (saved in settings)">
        win <input type="color" className={color} value={win} onChange={(e) => setColors(e.target.value, undefined)} data-testid="trade-win-color" />
      </label>
      <label className="flex items-center gap-1" title="Colour of losing trades (saved in settings)">
        loss <input type="color" className={color} value={loss} onChange={(e) => setColors(undefined, e.target.value)} data-testid="trade-loss-color" />
      </label>
      <label className="ml-auto flex cursor-pointer items-center gap-1" title="Draw stop-loss / take-profit risk-reward boxes between entry and exit">
        <input type="checkbox" checked={boxes} onChange={(e) => setBoxes(e.target.checked)} data-testid="trade-boxes" /> SL/TP boxes
      </label>
    </div>
  )
}

function Results() {
  const result = useBacktestStore((s) => s.result)
  const analyze = useTradeEmbedStore((s) => s.analyzeCurrentBacktest)
  const status = useBacktestStore((s) => s.status)
  const strategyPath = useBacktestStore((s) => s.strategyPath)
  const setSubTab = useBacktestStore((s) => s.setSubTab)
  const run = useBacktestStore((s) => s.run)
  const errLine = status.kind === 'error' ? errorLineFor(status.traceback, strategyPath) : null

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="backtest-results">
      {status.kind === 'error' && (
        <div className="shrink-0 border-b border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[11px] text-red-400" data-testid="backtest-error-banner">
          <div className="truncate" title={status.message}>{status.message}</div>
          <button className="underline" onClick={() => setSubTab('strategy')}>
            {errLine !== null ? `Show line ${errLine} in the source` : 'Open the strategy'}
          </button>
          {result && <span className="text-muted"> · the results below are from the last good run</span>}
        </div>
      )}
      {!result ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-muted">
          <div>{status.kind === 'running' ? 'Running the backtest…' : 'No backtest results yet.'}</div>
          {status.kind !== 'running' && (
            <button className="rounded border border-border px-2 py-1 text-xs text-fg hover:bg-hover" onClick={() => void run()}>
              Run Backtest (Cmd/Ctrl+Enter)
            </button>
          )}
        </div>
      ) : (
        <div className={`flex min-h-0 flex-1 flex-col ${status.kind === 'error' ? 'opacity-60' : ''}`}>
          <Cards r={result} />
          <div className="mx-3 mt-2 h-[100px] shrink-0 overflow-hidden rounded border border-border">
            <EquityChart />
          </div>
          <RunInfo r={result} />
          {result.trades.length > 0 && (
            <div className="shrink-0 px-3 pb-1">
              <button
                className="w-full rounded border border-border px-2 py-1 text-xs hover:bg-hover"
                data-testid="analyze-trade-embed"
                onClick={() => void analyze()}
                title="Index this backtest with trade-embed and open the Trade Embed view"
              >
                Analyze in Trade Embed
              </button>
            </div>
          )}
          <ChartStyle />
          <div className="flex min-h-[170px] flex-1 flex-col">
            <TradeLog />
          </div>
        </div>
      )}
    </div>
  )
}

function StrategyPicker() {
  const path = useBacktestStore((s) => s.strategyPath)
  const select = useBacktestStore((s) => s.selectStrategy)
  const pick = useBacktestStore((s) => s.pickStrategy)
  const [entries, setEntries] = useState<ScriptEntry[]>([])
  useEffect(() => {
    let cancelled = false
    workspace.listScripts('strategies').then((l) => !cancelled && setEntries(l)).catch(() => !cancelled && setEntries([]))
    return () => {
      cancelled = true
    }
  }, [])
  const listed = entries.some((e) => e.path === path)
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5">
      <select
        className="min-w-0 flex-1 rounded border border-border bg-bg px-1.5 py-1 text-xs text-fg outline-none focus:border-accent"
        value={path ?? ''}
        onChange={(e) => e.target.value && void select(e.target.value)}
        title={path ?? 'No strategy'}
        data-testid="strategy-picker"
      >
        {path && !listed && <option value={path}>{path.split(/[\\/]/).pop()}</option>}
        {!path && <option value="">No strategy</option>}
        {entries.map((e) => (
          <option key={e.path} value={e.path}>{e.name}</option>
        ))}
      </select>
      <button className="shrink-0 rounded border border-border px-1.5 py-1 text-[11px] hover:bg-hover" onClick={() => void pick()} title="Choose any .py strategy file">
        Open…
      </button>
    </div>
  )
}

function StrategyTab() {
  const path = useBacktestStore((s) => s.strategyPath)
  const revision = useBacktestStore((s) => s.strategyRevision)
  const status = useBacktestStore((s) => s.status)
  const schema = useBacktestStore((s) => s.paramsSchema)
  const overrides = useBacktestStore((s) => s.paramOverrides)
  const setParam = useBacktestStore((s) => s.setParam)
  const resetParams = useBacktestStore((s) => s.resetParams)
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="backtest-strategy">
      <StrategyPicker />
      <div className="max-h-[42%] shrink-0 overflow-y-auto border-b border-border">
        <ParamsForm schema={schema} overrides={overrides} setParam={setParam} resetParams={resetParams} hasScript={path !== null} noun="strategy" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 px-3 pb-0.5 pt-1.5 text-[10px] uppercase tracking-wide text-muted">Source (read-only)</div>
        <SourceViewer path={path} revision={revision} traceback={status.kind === 'error' ? status.traceback : null} testId="strategy-viewer" />
      </div>
    </div>
  )
}

const SUBTABS: { id: BacktestSubTab; label: string }[] = [
  { id: 'results', label: 'Results' },
  { id: 'strategy', label: 'Strategy & Params' }
]

/** Drawer tab B: run controls + status, then Results (cards, equity, trade log) or the Strategy source / params. */
export function BacktestPanel() {
  const subTab = useBacktestStore((s) => s.subTab)
  const setSubTab = useBacktestStore((s) => s.setSubTab)
  const run = useBacktestStore((s) => s.run)
  const running = useBacktestStore((s) => s.status.kind === 'running')
  const name = useBacktestStore((s) => s.strategyPath)?.split(/[\\/]/).pop() ?? 'no strategy'
  const net = useBacktestStore((s) => s.result?.summary.net_pnl)
  const ready = useAppStore((s) => s.bars.length > 0)
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="backtest-panel">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5">
        <button
          disabled={running || !ready}
          onClick={() => void run()}
          className="shrink-0 rounded bg-accent px-2 py-1 text-xs text-white disabled:cursor-not-allowed disabled:opacity-50"
          title="Run Backtest (Cmd/Ctrl+Enter)"
          data-testid="backtest-run"
        >
          {running ? 'Running…' : 'Run'}
        </button>
        <span className="min-w-0 flex-1 truncate text-xs" title={name}>{name}</span>
        {net !== undefined && !running && <span className="shrink-0 text-[11px] tabular-nums text-muted">{usd0(net, true)}</span>}
        <BacktestStatusPill />
      </div>
      <div className="flex shrink-0 border-b border-border text-[11px]">
        {SUBTABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
            data-testid={`bt-subtab-${t.id}`}
            className={`flex-1 px-2 py-1 ${subTab === t.id ? 'border-b border-accent text-fg' : 'text-muted hover:text-fg'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {subTab === 'results' ? <Results /> : <StrategyTab />}
    </div>
  )
}

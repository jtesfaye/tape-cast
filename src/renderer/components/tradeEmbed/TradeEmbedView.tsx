import { TRADE_EMBED_SPACES, TRADE_EMBED_WINDOW_TFS, type TradeEmbedSpace } from '@shared/tradeEmbed'
import { ClusterMap } from './ClusterMap'
import { DiagnosticsPanel } from './DiagnosticsPanel'
import { TradeMiniChart } from './TradeMiniChart'
import { useTradeEmbedStore, type TradeEmbedTab } from '../../store/useTradeEmbedStore'
import { fmtNum, fmtUsd, progressLabel } from '../../lib/tradeEmbedFormat'

const TABS: { id: TradeEmbedTab; label: string }[] = [
  { id: 'map', label: 'Cluster Map' },
  { id: 'neighbors', label: 'Similar Trades' },
  { id: 'pairs', label: 'Divergent Pairs' },
  { id: 'diagnostics', label: 'Diagnostics' }
]

const selectCls = 'rounded border border-border bg-bg px-1.5 py-1 text-xs text-fg outline-none focus:border-accent'
const btn = 'rounded border border-border px-2 py-1 text-xs hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50'

function SetupCard() {
  const python = useTradeEmbedStore((s) => s.python)
  const runs = useTradeEmbedStore((s) => s.runs)
  const browsePython = useTradeEmbedStore((s) => s.browsePython)
  const setPythonPath = useTradeEmbedStore((s) => s.setPythonPath)
  const openRun = useTradeEmbedStore((s) => s.openRun)
  const analyze = useTradeEmbedStore((s) => s.analyzeCurrentBacktest)
  const converting = useTradeEmbedStore((s) => s.converting)
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3 rounded border border-border bg-panel p-4" data-testid="trade-embed-setup">
      <h2 className="text-sm font-medium">Cluster</h2>
      <p className="text-xs text-muted">
        Index a backtest with <code>trade-embed</code> and explore clusters, similar setups, and divergent pairs.
        trade-embed runs in its own Python virtualenv, separate from this app.
      </p>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-muted">trade-embed Python executable</span>
        <div className="flex gap-2">
          <input
            data-testid="trade-embed-python-path"
            className={`${selectCls} min-w-0 flex-1`}
            value={python.path ?? ''}
            placeholder="/path/to/trade-embed/.venv/bin/python"
            onChange={(e) => void setPythonPath(e.target.value.trim() || null)}
          />
          <button className={btn} data-testid="trade-embed-browse-python" onClick={() => void browsePython()}>
            Browse…
          </button>
        </div>
        {!python.configured && (
          <span className="text-[11px] text-amber-400" data-testid="trade-embed-python-hint">
            Set or browse for the trade-embed Python executable. This app&apos;s own .venv is not used.
          </span>
        )}
        {python.configured && !python.exists && (
          <span className="text-[11px] text-red-400">That interpreter was not found on disk.</span>
        )}
      </label>
      <div className="flex gap-2">
        <button className="rounded bg-accent px-2 py-1 text-xs text-white disabled:opacity-50" disabled={converting} onClick={() => void analyze()} data-testid="trade-embed-analyze">
          Analyze current backtest
        </button>
      </div>
      <div>
        <div className="mb-1 text-[10px] uppercase tracking-wide text-muted">Saved runs</div>
        {runs.length === 0 ? (
          <div className="text-xs text-muted">No saved runs yet.</div>
        ) : (
          <ul className="flex flex-col gap-1" data-testid="trade-embed-run-list">
            {runs.map((r) => (
              <li key={r.id}>
                <button className={`${btn} w-full text-left`} onClick={() => void openRun(r.id)}>
                  {r.label}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function Toolbar() {
  const runs = useTradeEmbedStore((s) => s.runs)
  const active = useTradeEmbedStore((s) => s.activeRun)
  const openRun = useTradeEmbedStore((s) => s.openRun)
  const python = useTradeEmbedStore((s) => s.python)
  const browsePython = useTradeEmbedStore((s) => s.browsePython)
  const space = useTradeEmbedStore((s) => s.space)
  const method = useTradeEmbedStore((s) => s.method)
  const colorBy = useTradeEmbedStore((s) => s.colorBy)
  const setSpace = useTradeEmbedStore((s) => s.setSpace)
  const setMethod = useTradeEmbedStore((s) => s.setMethod)
  const setColorBy = useTradeEmbedStore((s) => s.setColorBy)
  const tab = useTradeEmbedStore((s) => s.tab)
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
      <select
        className={selectCls}
        data-testid="trade-embed-run-select"
        value={active?.id ?? ''}
        onChange={(e) => e.target.value && void openRun(e.target.value)}
      >
        {!active && <option value="">Select a run</option>}
        {runs.map((r) => (
          <option key={r.id} value={r.id}>{r.label}</option>
        ))}
      </select>
      {tab === 'map' && (
        <>
          <select className={selectCls} data-testid="trade-embed-space" value={space} onChange={(e) => void setSpace(e.target.value as TradeEmbedSpace)}>
            {TRADE_EMBED_SPACES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <div className="flex overflow-hidden rounded border border-border" data-testid="trade-embed-method">
            {(['pca', 'umap'] as const).map((m) => (
              <button key={m} className={`px-2 py-1 text-xs ${method === m ? 'bg-accent text-white' : 'hover:bg-hover'}`} onClick={() => void setMethod(m)}>
                {m.toUpperCase()}
              </button>
            ))}
          </div>
          <select className={selectCls} data-testid="trade-embed-color-by" value={colorBy} onChange={(e) => setColorBy(e.target.value as typeof colorBy)}>
            <option value="cluster">Color: cluster</option>
            <option value="pnl">Color: PnL</option>
            <option value="r">Color: R-multiple</option>
            <option value="side">Color: side</option>
          </select>
        </>
      )}
      <div className="min-w-0 flex-1" />
      <button className={btn} title={python.path ?? 'trade-embed Python'} onClick={() => void browsePython()}>
        Python…
      </button>
    </div>
  )
}

function NeighborsPane() {
  const query = useTradeEmbedStore((s) => s.queryWindow)
  const neighbors = useTradeEmbedStore((s) => s.neighbors)
  const selectedNeighborId = useTradeEmbedStore((s) => s.selectedNeighborId)
  const selectNeighbor = useTradeEmbedStore((s) => s.selectNeighbor)
  const neighborSpace = useTradeEmbedStore((s) => s.neighborSpace)
  const neighborK = useTradeEmbedStore((s) => s.neighborK)
  const windowTf = useTradeEmbedStore((s) => s.windowTf)
  const barsBefore = useTradeEmbedStore((s) => s.barsBefore)
  const barsAfter = useTradeEmbedStore((s) => s.barsAfter)
  const setNeighborQuery = useTradeEmbedStore((s) => s.setNeighborQuery)
  const selected = neighbors.find((n) => n.trade_id === selectedNeighborId) ?? neighbors[0] ?? null
  const neighborSpaces = TRADE_EMBED_SPACES.filter((s) => s !== 'path')
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="neighbor-explorer">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1">
          space
          <select className={selectCls} value={neighborSpace} onChange={(e) => void setNeighborQuery({ neighborSpace: e.target.value as TradeEmbedSpace })}>
            {neighborSpaces.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">
          k
          <input className={`${selectCls} w-14`} type="number" min={1} max={50} value={neighborK} onChange={(e) => void setNeighborQuery({ neighborK: Number(e.target.value) || 8 })} />
        </label>
        <label className="flex items-center gap-1">
          tf
          <select className={selectCls} value={windowTf} onChange={(e) => void setNeighborQuery({ windowTf: e.target.value })}>
            {TRADE_EMBED_WINDOW_TFS.map((tf) => (
              <option key={tf} value={tf}>{tf}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">
          before
          <input className={`${selectCls} w-14`} type="number" min={1} max={500} value={barsBefore} onChange={(e) => void setNeighborQuery({ barsBefore: Number(e.target.value) || 50 })} />
        </label>
        <label className="flex items-center gap-1">
          after
          <input className={`${selectCls} w-14`} type="number" min={1} max={500} value={barsAfter} onChange={(e) => void setNeighborQuery({ barsAfter: Number(e.target.value) || 20 })} />
        </label>
      </div>
      {!query ? (
        <div className="flex flex-1 items-center justify-center text-xs text-muted">Click a trade on the cluster map to inspect neighbors.</div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-2">
          <div className="flex w-52 shrink-0 flex-col overflow-y-auto rounded border border-border">
            {neighbors.map((n) => (
              <button
                key={n.trade_id}
                data-testid={`neighbor-${n.trade_id}`}
                className={`border-b border-border px-2 py-1.5 text-left text-[11px] hover:bg-hover ${selected?.trade_id === n.trade_id ? 'bg-hover' : ''}`}
                onClick={() => selectNeighbor(n.trade_id)}
              >
                <div className="flex justify-between">
                  <span>#{n.rank} {n.trade_id}</span>
                  <span className="tabular-nums text-muted">{fmtNum(n.similarity, 3)}</span>
                </div>
                <div className="text-muted">{n.side} · {fmtUsd(n.pnl)} · R {fmtNum(n.r_multiple)}</div>
              </button>
            ))}
          </div>
          <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-2 lg:grid-cols-2">
            <TradeMiniChart window={query} title={`Query ${query.trade_id}`} />
            {selected && <TradeMiniChart window={selected} title={`Neighbor ${selected.trade_id} · sim ${fmtNum(selected.similarity, 3)}`} />}
          </div>
        </div>
      )}
    </div>
  )
}

function PairsPane() {
  const pairs = useTradeEmbedStore((s) => s.pairs)
  const selectedPair = useTradeEmbedStore((s) => s.selectedPair)
  const pairWindows = useTradeEmbedStore((s) => s.pairWindows)
  const selectPair = useTradeEmbedStore((s) => s.selectPair)
  return (
    <div className="flex min-h-0 flex-1 gap-2" data-testid="divergent-pairs">
      <div className="flex w-80 shrink-0 flex-col overflow-y-auto rounded border border-border">
        {pairs.length === 0 && <div className="p-3 text-xs text-muted">No divergent pairs in this run.</div>}
        {pairs.map((p) => (
          <button
            key={`${p.trade_a_id}-${p.trade_b_id}`}
            data-testid={`pair-${p.trade_a_id}-${p.trade_b_id}`}
            className={`border-b border-border px-2 py-2 text-left text-[11px] hover:bg-hover ${selectedPair?.trade_a_id === p.trade_a_id && selectedPair.trade_b_id === p.trade_b_id ? 'bg-hover' : ''}`}
            onClick={() => void selectPair(p)}
          >
            <div className="font-medium">{p.trade_a_id} vs {p.trade_b_id}</div>
            <div className="text-muted">{p.summary}</div>
            <div className="mt-0.5 text-muted">
              pre {fmtNum(p.pre_entry_similarity, 3)} · path {fmtNum(p.path_similarity, 3)} · ΔPnL {fmtUsd(p.pnl_diff)} · ΔR {fmtNum(p.r_diff)}
            </div>
          </button>
        ))}
      </div>
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-2 lg:grid-cols-2">
        {pairWindows.length === 0 ? (
          <div className="col-span-full flex items-center justify-center text-xs text-muted">Select a pair to compare windows.</div>
        ) : (
          pairWindows.map((w) => <TradeMiniChart key={w.trade_id} window={w} />)
        )}
      </div>
    </div>
  )
}

export function TradeEmbedView() {
  const active = useTradeEmbedStore((s) => s.activeRun)
  const converting = useTradeEmbedStore((s) => s.converting)
  const progress = useTradeEmbedStore((s) => s.progress)
  const error = useTradeEmbedStore((s) => s.error)
  const loading = useTradeEmbedStore((s) => s.loading)
  const tab = useTradeEmbedStore((s) => s.tab)
  const setTab = useTradeEmbedStore((s) => s.setTab)
  const projection = useTradeEmbedStore((s) => s.projection)
  const colorBy = useTradeEmbedStore((s) => s.colorBy)
  const selectedTradeId = useTradeEmbedStore((s) => s.selectedTradeId)
  const clusterFilter = useTradeEmbedStore((s) => s.clusterFilter)
  const selectTrade = useTradeEmbedStore((s) => s.selectTrade)
  const setClusterFilter = useTradeEmbedStore((s) => s.setClusterFilter)
  const report = useTradeEmbedStore((s) => s.report)
  const cancelConvert = useTradeEmbedStore((s) => s.cancelConvert)
  const python = useTradeEmbedStore((s) => s.python)

  const showSetup = !active || !python.configured || !python.exists

  return (
    <div className="flex h-full w-full min-h-0 min-w-0 flex-1 flex-col bg-bg" data-testid="trade-embed-view">
      {converting && (
        <div className="flex items-center gap-2 border-b border-border bg-panel px-3 py-1.5 text-xs" data-testid="trade-embed-progress">
          <span>Indexing trades… {progress ? progressLabel(progress.done, progress.total, progress.stage) : 'starting'}</span>
          <button className={btn} onClick={() => void cancelConvert()}>Cancel</button>
        </div>
      )}
      {error && (
        <div className="border-b border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs text-red-400" data-testid="trade-embed-error">
          {error.message}
        </div>
      )}
      {showSetup ? (
        <div className="flex min-h-0 flex-1 items-start justify-center overflow-y-auto p-6">
          <SetupCard />
        </div>
      ) : (
        <>
          <Toolbar />
          <div className="flex shrink-0 border-b border-border text-xs">
            {TABS.map((t) => (
              <button
                key={t.id}
                data-testid={`trade-embed-tab-${t.id}`}
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 ${tab === t.id ? 'border-b-2 border-accent text-fg' : 'text-muted hover:text-fg'}`}
              >
                {t.label}
              </button>
            ))}
            {loading && <span className="ml-auto self-center px-3 text-muted">Loading…</span>}
            {report?.meta && (
              <span className="ml-auto self-center px-3 text-[11px] text-muted">
                {report.meta.trade_count} trades
                {active?.label ? ` · ${active.label}` : ''}
              </span>
            )}
          </div>
          <div className="flex min-h-0 flex-1 flex-col p-3">
            {tab === 'map' && projection && (
              <ClusterMap
                points={projection.points}
                clusters={projection.clusters}
                colorBy={colorBy}
                selectedId={selectedTradeId}
                clusterFilter={clusterFilter}
                onSelect={(id) => {
                  void selectTrade(id)
                  setTab('neighbors')
                }}
                onCluster={setClusterFilter}
              />
            )}
            {tab === 'neighbors' && <NeighborsPane />}
            {tab === 'pairs' && <PairsPane />}
            {tab === 'diagnostics' && <DiagnosticsPanel report={report} />}
          </div>
        </>
      )}
    </div>
  )
}

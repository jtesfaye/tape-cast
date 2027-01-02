# Backtest Workshop

A desktop app for traders who want to turn discretionary chart-reading ideas into algorithms they can test. It charts your NQ futures 1-minute data (Databento files), runs Python indicators and strategies that you write so their output is drawn straight onto the chart, backtests strategies with Backtesting.py, and has a built-in chat with a coding agent (Claude Code) plus a terminal for writing those scripts.

## What you can do with it

- **Look at the market.** Load a Databento NQ folder, or a `.parquet`/`.csv` file, and switch between the 1m, 5m, 15m, 1h, 4h and 1D timeframes. The window is a preset (Auto, 30D, 90D, 1Y, All) or **Custom** start and end dates (CME session dates in America/Chicago). Loaded data is cached locally, so later loads are fast.
- **Write indicators.** Python scripts in `indicators/` draw lines, zones, levels, markers and sub-panes (for example EMAs, fair value gaps, session highs/lows, RSI). With **Auto-Reload** on, saving a script re-runs it and redraws the chart without moving your zoom or scroll position. Each script's `PARAMS` become sliders and input fields in the collapsible sidebar on the **Chart** tab.
- **Backtest strategies.** Python strategies in `strategies/` run on [Backtesting.py](https://kernc.github.io/backtesting.py/) over the bars on the chart, so the preset or custom dates you picked are the backtest window. The results list those dates. The app draws the trades on the chart (entries, exits, stop-loss/take-profit boxes) and shows results such as net P&L, win rate, profit factor and max drawdown, an equity curve, and a trade log you can click to jump to a trade.
- **Find script errors quickly.** If a script fails, a toast shows the traceback, the failing line is highlighted, and **Copy Traceback for Agent** copies a report you can give to a coding agent.
- **Ask a coding agent in the app.** The **Chat** tab keeps a list of sessions and streams replies from the Claude Code CLI you already have logged in. It works in the repo folder, so it follows `CLAUDE.md`, which describes how to write indicators and strategies. You approve tool use, can attach chart context (symbol, script, last run, last error, screenshot), and can jump from an edit to the chart. When the agent saves an indicator or strategy, the chart re-runs it and the Chart tab shows a badge.
- **Use a terminal.** A shell inside the window, in the repo folder, so you can also run Claude Code or other commands there.
- **Explore trade clusters.** After a backtest, **Analyze in Trade Embed** indexes the trades with a separate `trade-embed` install and opens an interactive view: a 2D cluster map, similar-trade windows, divergent pairs, and the diagnostic report. Point **tradeEmbedPythonPath** at that install's Python executable (trade-embed does not use this app's `.venv`).

## Screenshots

**Chart view:** candles with indicator overlays, backtest trades, and a collapsible indicator-parameter sidebar.

![Chart view with indicator overlays and backtest results](docs/images/chart.png)

**Chat view:** sessions on the left, the conversation with the agent on the right.

![Chat view with the session list and a conversation](docs/images/chat.png)

## Requirements

- **macOS** (developed and tested on Apple silicon). The terminal's native module also builds on Linux, but Linux and Windows are not tested.
- **Node.js 20.17** and npm. Some dependencies are pinned to versions that work on Node 20.17 (see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)).
- **Python 3.12**, used for loading data, indicators and backtests.
- **A C++ toolchain** to rebuild the terminal module: Xcode command line tools on macOS (`xcode-select --install`).
- **Your own market data.** The app expects a folder of daily Databento `ohlcv-1m` files for NQ. The default folder is `/Volumes/My Passport/HistoricalData/NQ-5-Year_data-per-day/GLBX-20261202-SXPDMNKRXE`. If it isn't mounted, open another folder or file from the dataset menu.
- **Optional: Claude Code**, logged in, for the Chat tab and for running `claude` in the terminal. Everything else works without it.

## Quick start

From the repo root:

```bash
python3.12 -m venv .venv
.venv/bin/pip install -e python      # the `workshop` package + databento/pandas/pyarrow/pytest
npm install                          # also rebuilds node-pty for Electron 39

npm run dev                          # start the app
```

First launch: the window opens on **Chat**. Switch views with the Chat | Chart | Backtest | Cluster control, or `Cmd/Ctrl+1` through `Cmd/Ctrl+4`. The first load of a new Databento folder builds the cache and takes a few minutes; later loads take about a second.

## How it works

- The window is an Electron app with a React interface and a TradingView lightweight-charts candlestick chart.
- A Python package, `workshop`, runs in a background process. It loads and resamples the data, runs indicator scripts and runs backtests, and sends results back as JSON.
- A file watcher notices when an indicator or strategy file is saved and re-runs it.
- The chat talks to the `claude` command-line tool in headless mode. The app never reads or stores your Claude credentials.

```
src/main        Electron main process: settings, dialogs, Python bridge, terminal, agent sessions
src/preload     the bridge between the window and the main process
src/renderer    React UI: chart, backtest workspace, terminal, chat
src/shared      types shared by all three
python/workshop Python data loader, indicator runner, backtest engine
indicators/     indicator scripts (examples included)
strategies/     strategy scripts (examples included)
docs/           specifications and development notes
CLAUDE.md       rules for coding agents that write indicators and strategies
```

## Documentation

- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): stack and version pins, tests and smoke tests, data handling, and details of the indicator, backtest, terminal and chat features.
- [docs/SPEC.md](docs/SPEC.md): product vision, architecture and data contracts.
- [docs/SPEC-phase4-chat.md](docs/SPEC-phase4-chat.md): design of the Chat view.
- [indicators/README.md](indicators/README.md) and [strategies/README.md](strategies/README.md): how to write indicator and strategy scripts.
- [python/README.md](python/README.md): the Python CLI and data loader.

## License note

The backtest engine uses Backtesting.py, which is **AGPL-3.0**. This project only imports it as a library inside a local desktop app. If you distribute or host a modified combination, check the AGPL obligations.

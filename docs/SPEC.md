
# Technical Specification: Discretionary-to-Algo Backtesting Workshop

## 1. Product Vision & Core Workflow

A low-friction desktop workstation designed to eliminate the "blind coding" loop when translating discretionary price-action strategies into Python code.

  

**Target Human-in-the-Loop / AI Agent Workflow:**

  

1.  The user or an AI coding agent writes/edits a Python indicator or strategy script on disk.
    
2.  The application's file watcher detects the save event (`<100ms`), automatically executes the Python script against the active chart dataset, and hot-reloads the visual primitives (levels, zones, markers, sub-panes) onto the candlestick chart without losing the user's current zoom/pan viewport.
    
3.  The user visually verifies whether the script marks the intended discretionary structures (e.g., swing highs/lows, fair value gaps, liquidity sweeps).
    
4.  With one click (or keyboard shortcut), the user triggers the existing backtesting engine subprocess and inspects executed entries/exits directly overlaid on the same chart alongside a collapsible metrics drawer.
    

## 2. System Architecture & Tech Stack

To ensure a seamless future migration from **Electron Desktop** to a **Web App**, isolate all OS/filesystem operations behind a strict IPC/Adapter interface.

  

-   **Desktop Shell:** Electron (Main process handles filesystem watching, Python subprocess spawning, and local file dialogs).
    
-   **Frontend UI:** React 19 + TypeScript + Vite + Tailwind CSS + Zustand (state management).
    
-   **Charting Engine:** `lightweight-charts` (v5.x) using custom `ISeriesPrimitive` implementations for zones/boxes and horizontal rays.
    
-   **Code Editor (Optional/Embedded):** Monaco Editor (or external editor sync via `chokidar` file watching so external AI agents like Claude Code / Cursor / CLI agents can modify files directly on disk and trigger instant chart updates).
    
-   **Compute & Execution:** Python 3.11+ subprocesses communicating via structured JSON files/stdout.
    

### Portable Adapter Layer (Desktop-to-Web Readiness)

All frontend components must call a unified `WorkspaceService` interface rather than `window.electron` directly:

  

-   `loadMarketData(filePath, timeframe): Promise<OHLCV[]>`
    
-   `watchScript(scriptPath, onChangeCallback): Unsubscribe`
    
-   `runIndicator(scriptPath, dataPath, params): Promise<IndicatorOutputPayload>`
    
-   `runBacktest(configPath): Promise<BacktestResultPayload>`
    

## 3. UI Layout & Friction-Reduction Design

The UI follows a **Chart-First Workspace** paradigm with zero modal interruptions during iteration.

  

### Screen Regions

1.  **Top Control Bar (48px height):**
    
    -   **Dataset & Timeframe Selector:** File picker for local `.parquet` / `.csv` files + quick timeframe resampler (`15s`, `1m`, `5m`, `15m`, `1h`, `4h`, `1D`).
        
    -   **Active Indicator Script Pill:** Displays active `.py` filename, live status dot (`Idle` | `Running...` | `Synced 42ms` | `Syntax/Runtime Error`), and a toggle for **Auto-Reload on Save** (default: `ON`).
        
    -   **Action Controls:** `Run Indicator` (`Cmd/Ctrl + R`), `Run Backtest` (`Cmd/Ctrl + Enter`), and `Toggle Panels`.
        
2.  **Primary Viewport (75–85% screen area):**
    
    -   **Main Candlestick Chart:** Full-bleed TradingView Lightweight Chart.
        
    -   **Floating Legend / Object Tree (Top-Left Overlay):** Compact, translucent list of active visual layers returned by the Python script (e.g., `FVG Zones`, `Session Highs`, `Sweep Markers`, `Backtest Trades`) with one-click eye icons to toggle visibility and opacity without re-running Python.
        
    -   **Inline Error Toast (Bottom-Left Overlay):** If an AI agent introduces a Python traceback, display a non-blocking, copyable error banner with a "Copy Traceback for Agent" button so the chart stays visible.
        
3.  **Right Collapsible Drawer (resizable, default 384px, toggleable):**
    
    -   **Tab A — Script & Parameters:** Embedded lightweight editor (or live read-only viewer if editing externally) + auto-generated parameter sliders/inputs parsed from a `PARAMS` dictionary in the Python script.
        
    -   **Tab B — Backtest Results:** Compact summary cards (Net PnL, Win Rate, Profit Factor, Max Drawdown, Total Trades) and a clickable **Trade Log Table**. Clicking any trade row smoothly scrolls and centers the candlestick chart to that trade's entry/exit timestamp.
        
4.  **Bottom Terminal (toggleable, height-resizable):** an integrated login shell (`$SHELL -l`) with cwd at the workspace root, so an agent such as Claude Code can be run without leaving the chart. Dragging the drawer or the terminal must not call `fitContent()` and must keep `visibleLogicalRange`.
       

## 4. Data & Subprocess Contracts

### 4.1. Python Indicator Output Contract (`indicator_output.json`)

Any Python indicator script (or wrapper runner) outputs a standardized JSON payload so the UI can dynamically render arbitrary discretionary concepts without frontend code changes:

  

JSON

```
{
  "meta": {
    "script_name": "ict_fvg_liquidity.py",
    "execution_ms": 38,
    "error": null
  },
  "overlays": {
    "lines": [
      {
        "id": "ema_20",
        "name": "20 EMA",
        "color": "#3b82f6",
        "lineWidth": 2,
        "pane": "main",
        "data": [{ "time": 1733151600, "value": 21450.25 }]
      }
    ],
    "zones": [
      {
        "id": "fvg_104",
        "label": "Bullish FVG",
        "startTime": 1733151600,
        "endTime": 1733155200,
        "topPrice": 21465.00,
        "bottomPrice": 21452.50,
        "fillColor": "rgba(16, 185, 129, 0.18)",
        "borderColor": "rgba(16, 185, 129, 0.6)"
      }
    ],
    "horizontal_levels": [
      {
        "id": "asia_high",
        "label": "Asia High",
        "price": 21510.75,
        "startTime": 1733140800,
        "endTime": null,
        "color": "#f59e0b",
        "lineStyle": "dashed"
      }
    ],
    "markers": [
      {
        "time": 1733153400,
        "position": "aboveBar",
        "shape": "arrowDown",
        "color": "#ef4444",
        "text": "BSL Sweep"
      }
    ]
  }
}

```

_(Note: `endTime: null` on `horizontal_levels` instructs the chart primitive to extend the ray to the right edge of the visible viewport.)_

  

### 4.2. Backtesting Engine Subprocess Contract (`backtest_output.json`)

When the user triggers a backtest, Electron spawns the existing engine CLI as a child process and watches/reads the output JSON file:

  

JSON

```
{
  "summary": {
    "net_pnl": 4250.00,
    "win_rate": 0.583,
    "profit_factor": 2.14,
    "max_drawdown": -850.00,
    "total_trades": 48
  },
  "equity_curve": [
    { "time": 1733151600, "value": 50000.00 }
  ],
  "trades": [
    {
      "id": "T-001",
      "side": "LONG",
      "entry_time": 1733152200,
      "entry_price": 21455.00,
      "exit_time": 1733154000,
      "exit_price": 21495.00,
      "stop_loss": 21440.00,
      "take_profit": 21500.00,
      "pnl": 800.00,
      "tags": ["FVG_Entry", "AM_Session"]
    }
  ]
}

```

**Visual Trade Overlay:** Each trade in `trades` renders on the main candlestick chart as:

  

-   Entry & exit markers (`LONG` / `SHORT` arrows).
    
-   A dashed connecting line between `(entry_time, entry_price)` and `(exit_time, exit_price)` colored by profit/loss (e.g., green/neutral-grey vs. dark/black or red, configurable in theme settings).
    
-   Optional Stop-Loss and Take-Profit risk/reward boxes spanning `entry_time` to `exit_time`.
    

## 5. Custom Chart Primitives Specification (`lightweight-charts` v5)

Because Lightweight Charts v5 supports `ISeriesPrimitive` canvas hooks, the frontend agent must implement two reusable TypeScript primitives attached to the main `CandlestickSeries`:

  

1.  **`ZoneBoxPrimitive`**: Converts `(startTime, endTime, topPrice, bottomPrice)` into pixel coordinates via `timeScale.timeToCoordinate()` and `series.priceToCoordinate()`, rendering translucent rectangles with optional crisp 1px borders and corner labels. Must clip gracefully when `startTime` or `endTime` is off-screen.
    
2.  **`RayLevelPrimitive`**: Draws horizontal price rays from `startTime` to `endTime` (or canvas right edge if `null`) with a price label pill on the right axis.
    

**Viewport Preservation Rule:** When `indicator_output.json` updates on file save, the chart must **never** call `timeScale().fitContent()`. It must preserve the exact `logicalRange` (`getVisibleLogicalRange()` / `setVisibleLogicalRange()`) so the trader stays focused on the exact candles they are inspecting.

  

## 6. Phased Implementation Plan for AI Coding Agents

-   **Phase 1 — Electron + Chart Shell & Local Data Loader:**
    
    -   Scaffold Electron + Vite + React + TypeScript.
        
    -   Implement fast local `.parquet` / `.csv` reader (via Python `polars`/`pandas` or DuckDB helper) feeding OHLCV bars into `lightweight-charts` v5.
        
    -   Add timeframe switcher and persistent dark/low-glare theme configuration.
        
-   **Phase 2 — Custom Primitives & Live Python File Watcher:**
    
    -   Build `ZoneBoxPrimitive`, `RayLevelPrimitive`, and native series/marker mappers.
        
    -   Implement `chokidar` watcher on the active `.py` indicator script.
        
    -   Execute script on save, parse `indicator_output.json`, update primitives while preserving `visibleLogicalRange`, and surface Python tracebacks cleanly in the UI.
        
-   **Phase 3 — Backtest Engine Subprocess Integration & Trade Inspector:**
    
    -   Wire `Run Backtest` button to spawn the existing engine subprocess and ingest `backtest_output.json`.
        
    -   Render trade entry/exit connectors, SL/TP boxes, the collapsible metrics drawer, and click-to-jump trade log synchronization.
        
-   **Phase 4 — Agent Chat Workspace (Chat | Chart):**
    
    -   In-app sessions and a streaming chat with a swappable coding agent (Claude Code CLI behind `AgentProvider`), plus Chart-tab badges when a hidden chart updates. See [SPEC-phase4-chat.md](SPEC-phase4-chat.md).
        

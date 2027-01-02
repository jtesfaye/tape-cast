// Build, then run the app in smoke mode (WORKSHOP_SMOKE=1), each pass with a hard timeout:
//   1. main          load NQ 5m + 1h through the normal path, check the top-bar layout, screenshot
//   2. persist-set   set theme=light + timeframe=15m, confirm main stored them
//   3. persist-check fresh process, same userData: settings must be restored
// The smoke userData folder is reset before and after. Pass `-- --size=1024x720` for narrow layouts.
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAll } from './build.mjs'

const require = createRequire(import.meta.url)
const electronPath = require('electron')
// per pass; the main pass has the most steps (loads, indicator runs, 2 x 5 perf saves) and must outlast the
// renderer's own, more specific waits so a stall reports *what* stalled instead of a bare kill
const TIMEOUT_MS = { main: 240_000, indicators: 240_000, backtest: 300_000, 'persist-set': 90_000, 'persist-check': 90_000, terminal: 90_000, chat: 120_000, 'chat-persist': 90_000 }
// `npm run smoke -- --size=1024x720` exercises a narrow window (default 1440x900, clamped to the screen)
const sizeArg = process.argv.find((a) => a.startsWith('--size='))?.slice(7)
// `npm run smoke -- --only=backtest` runs a single pass (development aid; the full run is what counts)
const onlyArg = process.argv.find((a) => a.startsWith('--only='))?.slice(7)
const USER_DATA = join(tmpdir(), 'backtest-workshop-smoke-userdata')
const WORKSHOP_DIR = join(tmpdir(), 'backtest-workshop-smoke-workshop')

const PASSES = [
  {
    name: 'main',
    expect: [
      /^SMOKE_OK .* tf=5m$/m,
      /^SMOKE_OK .* tf=1h$/m,
      /^SMOKE_INDICATOR_OK tf=5m script=ema\.py status="Synced \d+ms" lines=1 /m,
      /^SMOKE_INDICATOR_OK tf=1h script=ema\.py status="Synced \d+ms" lines=1 /m,
      /^SMOKE_LAYOUT_OK /m,
      /^SMOKE_PERF script=perf_fvg\.py tf=5m save_to_applied_ms=\d+ /m,
      /^SMOKE_PERF script=perf_ema\.py tf=5m save_to_applied_ms=\d+ /m,
      /^SMOKE_OVERLAY_OK script=rsi /m,
      /^SMOKE_OVERLAY_OK script=sessions levels=.*Asia High.* markers=/m,
      /^SMOKE_OVERLAY_OK script=fvg zones=.* painted=[1-9]\d*/m,
      /^SMOKE_VIEWPORT_OK /m,
      /^SMOKE_TOAST_OK /m,
      /^SMOKE_TOAST_CLEARED /m,
      /^SMOKE_BACKTEST_OK strategy=ema_cross\.py trades=[1-9]\d* net_pnl=-?\d+\.\d\d equity_points=\d+ ms=\d+ via=button\+keyboard$/m
    ]
  },
  {
    name: 'indicators',
    expect: [
      /^SMOKE_IND_OK lines=[4-9]\d* zones=[1-9]\d* levels=[1-9]\d* markers=[1-9]\d* panes=[2-9] exec_ms=\d+ total_ms=\d+ /m,
      /^SMOKE_PARAMS_OK /m,
      /^SMOKE_WATCH_OK detect_ms=\d+ roundtrip_ms=\d+ range_before=(\S+) range_after=\1 /m,
      /^SMOKE_CLIPBOARD_OK length=\d+ script=1 params=1 traceback=1/m,
      /^SMOKE_ERR_OK status="Syntax Error" toast=1 error_line=\d+ viewer_highlight=1 copy=ok /m,
      /^SMOKE_ERR_RECOVERED status="Synced \d+ms" /m
    ]
  },
  {
    name: 'backtest',
    expect: [
      /^SMOKE_BT_OK trades=[1-9]\d* net_pnl=-?\d+\.\d\d win_rate=\d\.\d{3} pf=(null|\d+\.\d{3}) max_dd=-?\d+\.\d\d exec_ms=\d+ total_ms=\d+ painted_trades=[1-9]\d* range_unchanged=1$/m,
      /^SMOKE_BT_JUMP_OK trade=T-\d+ visible_before=(\d+) visible_after=\1 centered=1$/m,
      /^SMOKE_BT_NAV_OK /m,
      /^SMOKE_BT_ERR_OK status="Error" toast=1 banner=1 viewer_highlight=1 error_line=\d+ trades_kept=\d+ copy=ok$/m,
      /^SMOKE_BT_ERR_RECOVERED status="Done \d+ms" toast=0$/m,
      /^SMOKE_BT_WATCH_OK roundtrip_ms=\d+ trades=\d+ range_before=(\S+) range_after=\1 viewer_live=1$/m
    ]
  },
  { name: 'persist-set', expect: [/^SMOKE_PERSIST_SET /m] },
  { name: 'persist-check', expect: [/^SMOKE_PERSIST_OK theme=light tf=15m$/m] },
  // no market data: terminal echo + drawer drag. Safe to run with --only=terminal
  { name: 'terminal', expect: [/^SMOKE_TERMINAL_OK ping=1 range_unchanged=1 chart_full_width=1 sidebar=1 closed=1$/m] },
  {
    name: 'chat',
    expect: [/^SMOKE_CHAT_VIEW_OK range_unchanged=1$/m, /^SMOKE_CHAT_OK /m, /^SMOKE_CHAT_LIMIT_OK$/m, /^SMOKE_CHAT_BADGE_OK$/m]
  },
  { name: 'chat-persist', expect: [/^SMOKE_CHAT_PERSIST_OK sessions=[1-9]\d*$/m] }
]

function reset() {
  rmSync(USER_DATA, { recursive: true, force: true })
  rmSync(WORKSHOP_DIR, { recursive: true, force: true })
}

function runPass(pass) {
  return new Promise((resolve) => {
    const child = spawn(electronPath, ['.'], {
      stdio: ['ignore', 'pipe', 'inherit'],
      env: {
        ...process.env,
        WORKSHOP_SMOKE: '1',
        WORKSHOP_SMOKE_PASS: pass.name,
        WORKSHOP_SMOKE_USERDATA: USER_DATA,
        WORKSHOP_DIR,
        WORKSHOP_AGENT: pass.name === 'chat' || pass.name === 'chat-persist' ? 'mock' : process.env.WORKSHOP_AGENT,
        ...(sizeArg ? { WORKSHOP_SMOKE_SIZE: sizeArg } : {})
      }
    })
    let out = ''
    child.stdout.on('data', (d) => {
      out += d
      process.stdout.write(d)
    })
    const timer = setTimeout(() => {
      console.error(`SMOKE_FAIL [${pass.name}] timeout after ${TIMEOUT_MS[pass.name] / 1000}s`)
      child.kill('SIGKILL')
    }, TIMEOUT_MS[pass.name])
    child.on('exit', (code, signal) => {
      clearTimeout(timer)
      const missing = pass.expect.filter((re) => !re.test(out))
      const ok = code === 0 && missing.length === 0
      if (!ok) {
        console.error(`SMOKE_FAIL [${pass.name}] exit=${code} signal=${signal} missing=${missing.join(' ')}`)
      }
      resolve(ok)
    })
  })
}

let allOk = true
try {
  await buildAll()
  reset()
  const only = new Set((onlyArg || '').split(',').filter(Boolean))
  for (const pass of PASSES.filter((p) => only.size === 0 || only.has(p.name))) {
    if (!(await runPass(pass))) {
      allOk = false
      break
    }
  }
} finally {
  reset()
}
if (allOk) console.log(onlyArg ? `SMOKE_PASS_OK (${onlyArg} only)` : 'SMOKE_ALL_OK (main, indicators, backtest, persist-set, persist-check, terminal, chat, chat-persist)')
process.exit(allOk ? 0 : 1)

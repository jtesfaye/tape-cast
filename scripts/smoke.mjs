// Build, then run the app headlessly-ish in smoke mode (WORKSHOP_SMOKE=1) with a hard timeout.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { buildAll } from './build.mjs'

const require = createRequire(import.meta.url)
const electronPath = require('electron')
const TIMEOUT_MS = 90_000

await buildAll()

const child = spawn(electronPath, ['.'], {
  stdio: ['ignore', 'pipe', 'inherit'],
  env: { ...process.env, WORKSHOP_SMOKE: '1' }
})
let out = ''
child.stdout.on('data', (d) => {
  out += d
  process.stdout.write(d)
})
const timer = setTimeout(() => {
  console.error(`SMOKE_FAIL timeout after ${TIMEOUT_MS / 1000}s`)
  child.kill('SIGKILL')
}, TIMEOUT_MS)

child.on('exit', (code, signal) => {
  clearTimeout(timer)
  const oks = out.split('\n').filter((l) => l.startsWith('SMOKE_OK')).length
  if (code === 0 && oks >= 2) process.exit(0)
  console.error(`smoke failed: exit=${code} signal=${signal} ok_lines=${oks}`)
  process.exit(1)
})

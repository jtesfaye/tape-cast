// Dev: Vite dev server for the renderer + esbuild for main/preload, then launch Electron.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'vite'
import { buildElectron } from './build.mjs'

const require = createRequire(import.meta.url)
const electronPath = require('electron')

await buildElectron()
const server = await createServer()
await server.listen()
const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5173/'

const child = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  env: { ...process.env, VITE_DEV_SERVER_URL: url }
})
child.on('exit', async () => {
  await server.close()
  process.exit(0)
})

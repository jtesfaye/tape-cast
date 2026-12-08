// Rebuild node-pty for the pinned Electron (39.8.10). @electron/rebuild 4.x needs Node >= 22.12,
// which this project cannot require (the dev Mac is Node 20.17), so 3.7.2 is pinned on purpose.
// node-pty's own install builds for the system Node; Electron has a different ABI, so this step
// is what makes `npm run dev` and `npm run build` actually spawn a shell.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const bin = join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'electron-rebuild.cmd' : 'electron-rebuild')

if (!existsSync(bin)) {
  console.error('electron-rebuild is not installed. Run npm install from the repo root.')
  process.exit(1)
}

const result = spawnSync(bin, ['-f', '-w', 'node-pty'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    PYTHON: process.env.PYTHON || 'python3',
    npm_config_python: process.env.npm_config_python || 'python3'
  }
})

if (result.status !== 0) {
  console.error(
    [
      '',
      'node-pty failed to rebuild for Electron 39.8.10.',
      'The terminal panel needs this native module. The chart app otherwise still builds,',
      'but opening the terminal will show this error until the rebuild succeeds.',
      'On macOS, install the Xcode command line tools (`xcode-select --install`) and Python 3,',
      'then run `npm run rebuild:native`. Do not upgrade Electron or Node to make this pass.',
      ''
    ].join('\n')
  )
  process.exit(result.status ?? 1)
}

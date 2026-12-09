import { dirname } from 'node:path'

const STRIPPED = new Set(['ELECTRON_RUN_AS_NODE', 'ATOM_SHELL_INTERNAL_RUN_AS_NODE', 'npm_execpath', 'npm_node_execpath', 'npm_command'])

/** npm sets these when the app is launched via `npm run dev`. A login shell then warns (nvm: npm_config_prefix). */
function isNpmNoise(key: string): boolean {
  return STRIPPED.has(key) || key.startsWith('npm_config_') || key.startsWith('npm_lifecycle_') || key.startsWith('npm_package_') || key.startsWith('NPM_CONFIG_')
}

export interface ShellLaunch {
  file: string
  args: string[]
}

/**
 * `$SHELL -l` so login profiles run, then (bash/zsh) an interactive shell that inherits them.
 * The `-c` script puts `~/.local/bin` back at the front of PATH after macOS path_helper, which
 * rewrites PATH during `/etc/zprofile`. `$0` is the shell path passed as an argument, not
 * interpolated into the script.
 */
export function loginShell(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): ShellLaunch {
  if (platform === 'win32') {
    const file = (env.SHELL && env.SHELL.trim()) || env.ComSpec || env.COMSPEC || 'powershell.exe'
    const base = file.replace(/^.*[\\/]/, '').toLowerCase()
    if (base === 'cmd.exe' || base === 'cmd') return { file, args: [] }
    if (base.includes('powershell')) return { file, args: ['-NoLogo'] }
    return { file, args: ['-l'] }
  }
  const file = env.SHELL && env.SHELL.trim() ? env.SHELL.trim() : '/bin/bash'
  const base = file.replace(/^.*[/]/, '').toLowerCase()
  if (base === 'zsh' || base === 'bash') {
    return {
      file,
      args: ['-l', '-c', 'export PATH="$HOME/.local/bin:$PATH"; exec "$0" -i', file]
    }
  }
  return { file, args: ['-l'] }
}

/** Environment for the pty: the parent env, `~/.local/bin` on PATH, and a color terminal. */
export function terminalEnv(base: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(base)) {
    if (typeof value === 'string' && !isNpmNoise(key)) env[key] = value
  }
  const sep = platform === 'win32' ? ';' : ':'
  const localBin = platform === 'win32' ? `${home}\\.local\\bin` : `${home}/.local/bin`
  const current = env.PATH ?? env.Path ?? ''
  const parts = current.split(sep).filter(Boolean)
  if (!parts.includes(localBin)) {
    const next = [localBin, ...parts].join(sep)
    env.PATH = next
    if (platform === 'win32') env.Path = next
  }
  env.TERM = 'xterm-256color'
  if (!env.COLORTERM) env.COLORTERM = 'truecolor'
  if (!env.LANG && platform !== 'win32') env.LANG = 'en_US.UTF-8'
  env.TERM_PROGRAM = 'backtest-workshop'
  return env
}

/** `app.getAppPath()` is the repo in dev and may be an asar path when packaged. */
export function workspaceCwd(appPath: string): string {
  if (appPath.endsWith('.asar')) return dirname(appPath)
  return appPath
}

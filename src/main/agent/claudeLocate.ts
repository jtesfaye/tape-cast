import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Executable names, most specific first. Windows installs ship `claude.cmd`. */
export function claudeCandidateNames(platform: NodeJS.Platform): string[] {
  return platform === 'win32' ? ['claude.cmd', 'claude.exe', 'claude'] : ['claude']
}

export function claudeSearchDirs(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string[] {
  const sep = platform === 'win32' ? ';' : ':'
  const pathValue = platform === 'win32' ? (env.Path ?? env.PATH ?? '') : (env.PATH ?? '')
  const fromPath = pathValue.split(sep).filter(Boolean)
  const extra =
    platform === 'win32'
      ? [
          join(home, '.local', 'bin'),
          join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'npm'),
          join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'claude')
        ]
      : [join(home, '.local', 'bin'), '/usr/local/bin', '/opt/homebrew/bin']
  return [...extra, ...fromPath]
}

/** Resolve the Claude Code CLI. `CLAUDE_BIN` wins when that file exists. Never a user-typed path from the renderer. */
export function locateClaude(opts: {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  home: string
  exists?: (p: string) => boolean
}): string | null {
  const exists = opts.exists ?? existsSync
  const explicit = opts.env.CLAUDE_BIN?.trim()
  if (explicit && exists(explicit)) return explicit
  const names = claudeCandidateNames(opts.platform)
  const seen = new Set<string>()
  for (const dir of claudeSearchDirs(opts.platform, opts.env, opts.home)) {
    for (const name of names) {
      const full = join(dir, name)
      if (seen.has(full)) continue
      seen.add(full)
      if (exists(full)) return full
    }
  }
  return null
}

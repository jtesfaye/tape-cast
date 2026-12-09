import { existsSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'

export interface PathProbe {
  exists?: (p: string) => boolean
  realpath?: (p: string) => string
}

/**
 * Resolve `candidate` against `root` and reject anything that escapes it,
 * including `..` and a symlink whose real path leaves the workspace.
 */
export function resolveInsideWorkspace(root: string, candidate: string, probe: PathProbe = {}): string | null {
  if (!candidate || candidate.includes('\0')) return null
  const exists = probe.exists ?? existsSync
  const real = probe.realpath ?? ((p: string) => realpathSync(p))
  const logicalBase = resolve(root)
  // Compare canonical paths on both sides: on macOS the temp dir (and some home dirs) is reached
  // through a symlink (/var -> /private/var), so a realpath'd target would otherwise look "outside".
  let base = logicalBase
  if (exists(base)) {
    try {
      base = real(base)
    } catch {
      return null
    }
  }
  const abs = resolve(logicalBase, candidate)
  let current = abs
  const suffix: string[] = []
  while (!exists(current)) {
    const parent = resolve(current, '..')
    if (parent === current) break
    suffix.unshift(current.slice(parent.length + 1))
    current = parent
  }
  let rooted = current
  if (exists(current)) {
    try {
      rooted = real(current)
    } catch {
      return null
    }
  }
  const target = suffix.length ? resolve(rooted, ...suffix) : rooted
  const rel = relative(base, target)
  if (rel.startsWith('..') || isAbsolute(rel)) return null
  // hand back the caller's own (logical) spelling of the path, not the canonical one
  return abs
}

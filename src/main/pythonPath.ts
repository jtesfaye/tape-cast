import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Platform venv interpreter: `.venv/bin/python` or `.venv/Scripts/python.exe`. */
export function venvPython(repoRoot: string, platform: NodeJS.Platform): string {
  if (platform === 'win32') return join(repoRoot, '.venv', 'Scripts', 'python.exe')
  return join(repoRoot, '.venv', 'bin', 'python')
}

/**
 * Configured interpreter, else the venv layout for this OS.
 * If that file is missing but the other layout exists (a copied tree, or a POSIX venv on Windows), use it.
 */
export function resolvePython(
  repoRoot: string,
  configured: string | null,
  platform: NodeJS.Platform = process.platform,
  exists: (p: string) => boolean = existsSync
): string {
  if (configured) return configured
  const primary = venvPython(repoRoot, platform)
  if (exists(primary)) return primary
  const alternate =
    platform === 'win32' ? join(repoRoot, '.venv', 'bin', 'python') : join(repoRoot, '.venv', 'Scripts', 'python.exe')
  if (exists(alternate)) return alternate
  return primary
}

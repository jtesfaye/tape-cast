import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** tape-cast parquet cache root (`$WORKSHOP_CACHE_DIR` or `<repo>/cache`). */
export function workshopCacheRoot(repoRoot: string, env: NodeJS.ProcessEnv = process.env): string {
  const override = env.WORKSHOP_CACHE_DIR
  if (override && override.trim()) return override
  return join(repoRoot, 'cache')
}

export function tradeEmbedRunsRoot(userData: string): string {
  return join(userData, 'trade-embed-runs')
}

export function pythonExists(path: string | null | undefined, exists: (p: string) => boolean = existsSync): boolean {
  return Boolean(path && exists(path))
}

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const RENDERER = fileURLToPath(new URL('.', import.meta.url))
/** The only renderer files allowed to touch the Electron bridge. */
const ALLOWED = new Set([
  'services/ElectronWorkspaceService.ts',
  'services/ElectronWorkspaceService.test.ts',
  'architecture.test.ts'
])
const FORBIDDEN = /window\s*\.\s*(electron|workshopBridge)\b|\bworkshopBridge\b|\bipcRenderer\b|from\s+['"]electron['"]|\belectronAPI\b/

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

describe('portable adapter layer', () => {
  const files = walk(RENDERER).filter((f) => /\.(ts|tsx)$/.test(f))

  it('finds renderer sources', () => {
    expect(files.length).toBeGreaterThan(5)
  })

  it('only the Electron adapter references window.electron / the preload bridge', () => {
    const offenders = files
      .map((f) => relative(RENDERER, f))
      .filter((rel) => !ALLOWED.has(rel))
      .filter((rel) => FORBIDDEN.test(readFileSync(join(RENDERER, rel), 'utf8')))
    expect(offenders).toEqual([])
  })

  it('the adapter itself does reference the bridge (guards against a vacuous pass)', () => {
    expect(FORBIDDEN.test(readFileSync(join(RENDERER, 'services/ElectronWorkspaceService.ts'), 'utf8'))).toBe(true)
  })

  it('the renderer does not import node-pty, child_process, or fs (those stay in the main process)', () => {
    const osImport = /from\s+['"]node-pty['"]|require\(\s*['"]node-pty['"]\s*\)|from\s+['"]node:(?:child_process|fs)['"]|from\s+['"](?:child_process|fs)['"]/
    const offenders = files
      .map((f) => relative(RENDERER, f))
      .filter((rel) => !ALLOWED.has(rel) && !rel.endsWith('.test.ts'))
      .filter((rel) => osImport.test(readFileSync(join(RENDERER, rel), 'utf8')))
    expect(offenders).toEqual([])
  })
})

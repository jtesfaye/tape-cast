import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveInsideWorkspace } from './workspacePath'

describe('workspace confinement', () => {
  it('accepts a script inside the root and rejects traversal and a symlink that escapes', () => {
    const root = mkdtempSync(join(tmpdir(), 'ws-'))
    mkdirSync(join(root, 'indicators'))
    writeFileSync(join(root, 'indicators', 'ema.py'), 'x')
    const outside = mkdtempSync(join(tmpdir(), 'out-'))
    writeFileSync(join(outside, 'secret.txt'), 'no')
    symlinkSync(outside, join(root, 'link'))

    expect(resolveInsideWorkspace(root, 'indicators/ema.py')).toBe(join(root, 'indicators', 'ema.py'))
    expect(resolveInsideWorkspace(root, 'indicators/../../etc/passwd')).toBeNull()
    expect(resolveInsideWorkspace(root, join(outside, 'secret.txt'))).toBeNull()
    expect(resolveInsideWorkspace(root, 'link/secret.txt')).toBeNull()
    expect(resolveInsideWorkspace(root, 'indicators/new.py')).toBe(join(root, 'indicators', 'new.py'))
  })
})

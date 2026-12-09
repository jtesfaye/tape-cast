import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { locateClaude } from './claudeLocate'

describe('locateClaude', () => {
  it('prefers claude.cmd on Windows and CLAUDE_BIN when that file exists', () => {
    const home = 'C:\\Users\\me'
    const npm = join(home, 'AppData', 'Roaming', 'npm')
    const found = locateClaude({
      platform: 'win32',
      env: { Path: 'C:\\Windows', APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local') },
      home,
      exists: (p) => p === join(npm, 'claude.cmd') || p === join(npm, 'claude.exe')
    })
    expect(found).toBe(join(npm, 'claude.cmd'))

    const pinned = locateClaude({
      platform: 'darwin',
      env: { CLAUDE_BIN: '/opt/claude', PATH: '/usr/bin' },
      home: '/Users/me',
      exists: (p) => p === '/opt/claude'
    })
    expect(pinned).toBe('/opt/claude')
  })

  it('finds ~/.local/bin/claude on macOS and Linux', () => {
    const home = '/Users/me'
    expect(
      locateClaude({
        platform: 'darwin',
        env: { PATH: '/usr/bin' },
        home,
        exists: (p) => p === join(home, '.local', 'bin', 'claude')
      })
    ).toBe(join(home, '.local', 'bin', 'claude'))
    expect(locateClaude({ platform: 'linux', env: { PATH: '/usr/bin' }, home: '/home/me', exists: () => false })).toBeNull()
  })
})

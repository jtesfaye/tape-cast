import { describe, expect, it } from 'vitest'
import { loginShell, terminalEnv, workspaceCwd } from './terminalEnv'

describe('loginShell', () => {
  it('starts zsh and bash as a login shell that re-execs interactive with ~/.local/bin first', () => {
    expect(loginShell({ SHELL: '/bin/zsh' }, 'darwin')).toEqual({
      file: '/bin/zsh',
      args: ['-l', '-c', 'export PATH="$HOME/.local/bin:$PATH"; exec "$0" -i', '/bin/zsh']
    })
    expect(loginShell({ SHELL: '/bin/bash' }, 'linux').args[0]).toBe('-l')
    expect(loginShell({ SHELL: '/bin/bash' }, 'linux').args[3]).toBe('/bin/bash')
  })

  it('falls back to bash and still passes -l for other unix shells', () => {
    expect(loginShell({}, 'linux').file).toBe('/bin/bash')
    expect(loginShell({ SHELL: '/usr/local/bin/fish' }, 'linux')).toEqual({
      file: '/usr/local/bin/fish',
      args: ['-l']
    })
  })

  it('falls back to PowerShell when Windows has no SHELL and no ComSpec', () => {
    expect(loginShell({}, 'win32')).toEqual({ file: 'powershell.exe', args: ['-NoLogo'] })
  })

  it('does not pass -l to cmd.exe', () => {
    expect(loginShell({ ComSpec: 'C:\\Windows\\System32\\cmd.exe' }, 'win32')).toEqual({
      file: 'C:\\Windows\\System32\\cmd.exe',
      args: []
    })
  })
})

describe('terminalEnv', () => {
  it('prepends ~/.local/bin, forces a color TERM, and drops Electron-only variables', () => {
    const env = terminalEnv(
      { PATH: '/usr/bin:/bin', HOME: '/Users/me', ELECTRON_RUN_AS_NODE: '1', LANG: 'en_US.UTF-8', EMPTY: undefined },
      '/Users/me',
      'darwin'
    )
    expect(env.PATH?.startsWith('/Users/me/.local/bin:')).toBe(true)
    expect(env.PATH).toContain('/usr/bin')
    expect(env.TERM).toBe('xterm-256color')
    expect(env.COLORTERM).toBe('truecolor')
    expect(env.LANG).toBe('en_US.UTF-8')
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect('EMPTY' in env).toBe(false)
    const launched = terminalEnv(
      { PATH: '/usr/bin', npm_config_prefix: '/', npm_lifecycle_event: 'dev', NPM_CONFIG_CACHE: '/tmp' },
      '/Users/me',
      'linux'
    )
    expect(launched.npm_config_prefix).toBeUndefined()
    expect(launched.npm_lifecycle_event).toBeUndefined()
    expect(launched.NPM_CONFIG_CACHE).toBeUndefined()
    expect(launched.PATH).toContain('/usr/bin')
  })

  it('does not duplicate ~/.local/bin when it is already present', () => {
    const env = terminalEnv({ PATH: '/Users/me/.local/bin:/usr/bin' }, '/Users/me', 'linux')
    expect(env.PATH).toBe('/Users/me/.local/bin:/usr/bin')
  })
})

describe('workspaceCwd', () => {
  it('uses the app path, or the folder that contains a packaged asar', () => {
    expect(workspaceCwd('/repo')).toBe('/repo')
    expect(workspaceCwd('/Applications/Workshop.app/Contents/Resources/app.asar')).toBe(
      '/Applications/Workshop.app/Contents/Resources'
    )
  })
})

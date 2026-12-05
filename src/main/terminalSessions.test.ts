import { describe, expect, it, vi } from 'vitest'
import { TerminalSessions, clampPtySize, type PtyHandle, type PtySpawn } from './terminalSessions'

function fakePty(over: Partial<PtyHandle> = {}): PtyHandle & { emitData: (d: string) => void; emitExit: (code: number) => void } {
  let onData: ((d: string) => void) | null = null
  let onExit: ((e: { exitCode: number; signal?: number }) => void) | null = null
  const pty: PtyHandle & { emitData: (d: string) => void; emitExit: (code: number) => void } = {
    pid: 42,
    write: vi.fn(),
    resize: vi.fn(),
    kill: vi.fn(),
    onData: (cb) => {
      onData = cb
    },
    onExit: (cb) => {
      onExit = cb
    },
    emitData: (d) => onData?.(d),
    emitExit: (code) => onExit?.({ exitCode: code }),
    ...over
  }
  return pty
}

function host(spawn?: PtySpawn) {
  const data: { id: string; data: string }[] = []
  const exits: { id: string; exitCode: number }[] = []
  const sessions = new TerminalSessions(
    spawn ??
      (() => {
        throw new Error('spawn not stubbed')
      }),
    () => ({ file: '/bin/zsh', args: ['-l'], cwd: '/repo', env: { PATH: '/repo-bin' } }),
    {
      onData: (id, d) => data.push({ id, data: d }),
      onExit: (e) => exits.push({ id: e.id, exitCode: e.exitCode })
    }
  )
  return { sessions, data, exits }
}

describe('clampPtySize', () => {
  it('falls back and clamps', () => {
    expect(clampPtySize(Number.NaN, Number.NaN)).toEqual({ cols: 80, rows: 24 })
    expect(clampPtySize(0, 0)).toEqual({ cols: 2, rows: 1 })
    expect(clampPtySize(9000, 9000)).toEqual({ cols: 500, rows: 200 })
    expect(clampPtySize(100.2, 40.8)).toEqual({ cols: 100, rows: 41 })
  })
})

describe('TerminalSessions', () => {
  it('spawns the resolved shell, forwards data, and resizes with clamped dimensions', () => {
    const pty = fakePty()
    const spawn = vi.fn(() => pty)
    const { sessions, data } = host(spawn)
    const info = sessions.open(100.6, 30)
    expect(info).toMatchObject({ id: 't1', cwd: '/repo', shell: '/bin/zsh', cols: 101, rows: 30, pid: 42 })
    expect(spawn).toHaveBeenCalledWith('/bin/zsh', ['-l'], expect.objectContaining({ cwd: '/repo', cols: 101, rows: 30 }))
    pty.emitData('hello')
    expect(data).toEqual([{ id: 't1', data: 'hello' }])
    expect(sessions.resize('t1', 1, 80)).toBe(true)
    expect(pty.resize).toHaveBeenCalledWith(2, 80)
    expect(sessions.write('t1', 'ls\n')).toBe(true)
    expect(pty.write).toHaveBeenCalledWith('ls\n')
  })

  it('close kills the pty and a later write does nothing; exit drops the session', () => {
    const pty = fakePty()
    const { sessions, exits } = host(() => pty)
    const info = sessions.open(80, 24)
    expect(sessions.close(info.id)).toBe(true)
    expect(pty.kill).toHaveBeenCalledTimes(1)
    expect(sessions.write(info.id, 'x')).toBe(false)
    expect(sessions.close(info.id)).toBe(false)
    // exit after an intentional close is ignored (the session is already gone)
    pty.emitExit(0)
    expect(exits).toEqual([])

    const pty2 = fakePty()
    const h2 = host(() => pty2)
    const again = h2.sessions.open(80, 24)
    pty2.emitExit(3)
    expect(h2.exits).toEqual([{ id: again.id, exitCode: 3 }])
    expect(h2.sessions.has(again.id)).toBe(false)
  })

  it('closeAll kills every session', () => {
    const ptys = [fakePty({ pid: 1 }), fakePty({ pid: 2 })]
    let n = 0
    const { sessions } = host(() => ptys[n++]!)
    sessions.open(80, 24)
    sessions.open(80, 24)
    sessions.closeAll()
    expect(ptys[0]!.kill).toHaveBeenCalled()
    expect(ptys[1]!.kill).toHaveBeenCalled()
    sessions.closeAll()
  })

  it('rejects empty and oversized writes, unknown ids, and a spawn failure', () => {
    const pty = fakePty()
    const { sessions } = host(() => pty)
    const info = sessions.open(80, 24)
    expect(sessions.write(info.id, '')).toBe(false)
    expect(sessions.write(info.id, 'x'.repeat(1_000_001))).toBe(false)
    expect(sessions.write('nope', 'x')).toBe(false)
    expect(sessions.resize('nope', 80, 24)).toBe(false)
    expect(pty.write).not.toHaveBeenCalled()

    const broken = host(() => {
      throw new Error('posix_spawnp failed')
    })
    expect(() => broken.sessions.open(80, 24)).toThrow(/Could not start \/bin\/zsh: posix_spawnp failed/)
    expect(broken.sessions.has('t1')).toBe(false)
  })

  it('stops forwarding data after the session is closed', () => {
    const pty = fakePty()
    const { sessions, data } = host(() => pty)
    const info = sessions.open(80, 24)
    sessions.close(info.id)
    pty.emitData('late')
    expect(data).toEqual([])
  })
})

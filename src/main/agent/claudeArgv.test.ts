import { describe, expect, it } from 'vitest'
import { buildClaudeArgs, spawnPlan } from './claudeArgv'

describe('claude argv', () => {
  it('passes stream-json, resume, model, effort and the allow-list', () => {
    const args = buildClaudeArgs({
      resumeId: 'sess-1',
      model: 'sonnet',
      effort: 'high',
      allowedTools: ['Read', 'Bash(npm:*)', 'Bash(git:*)']
    })
    expect(args).toContain('--output-format')
    expect(args).toContain('stream-json')
    expect(args).toContain('--include-partial-messages')
    expect(args).toContain('--permission-prompt-tool')
    expect(args).toContain('--resume')
    expect(args).toContain('sess-1')
    expect(args).toContain('--model')
    expect(args).toContain('--effort')
    expect(args.join(' ')).toContain('Bash(npm:*)')
  })

  it('never emits --dangerously-skip-permissions, even if a setting tries to smuggle it', () => {
    const args = buildClaudeArgs({
      allowedTools: ['Read', '--dangerously-skip-permissions', 'Bash(dangerously-skip-permissions)']
    })
    expect(args.join(' ')).not.toContain('dangerously-skip-permissions')
    expect(args).toContain('--allowedTools')
    expect(() => buildClaudeArgs({ model: '--dangerously-skip-permissions', allowedTools: [] })).toThrow(/invalid model/)
    expect(() => buildClaudeArgs({ resumeId: 'bad id', allowedTools: [] })).toThrow(/invalid resume/)
  })

  it('spawns claude.cmd through cmd.exe and never with a shell flag', () => {
    const plan = spawnPlan('win32', 'C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd', ['-p', '--verbose'])
    expect(plan.file).toBe('cmd.exe')
    expect(plan.args[0]).toBe('/d')
    expect(plan.args.join(' ')).toContain('"C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd"')
    expect(plan.args.join(' ')).not.toContain('shell')
    expect(spawnPlan('linux', '/home/me/.local/bin/claude', ['-p'])).toEqual({
      file: '/home/me/.local/bin/claude',
      args: ['-p']
    })
    expect(() => spawnPlan('win32', 'C:\\bad&claude.cmd', ['-p'])).toThrow(/unsafe/)
  })
})

import { describe, expect, it } from 'vitest'
import { describeTool, isScriptPath } from './diff'

describe('tool diffs', () => {
  it('counts a unified diff for an edit and a created file', () => {
    const edit = describeTool('Edit', {
      file_path: '/repo/indicators/cisd.py',
      old_string: 'a\nb\nc',
      new_string: 'a\nB\nc\nd'
    })
    expect(edit.summary).toBe('Edited indicators/cisd.py +2 −1')
    expect(edit.text).toContain('-b')
    expect(edit.text).toContain('+B')
    expect(isScriptPath(edit.path)).toBe(true)

    const created = describeTool('Write', { file_path: 'strategies/new.py', content: 'class S:\n    pass\n' })
    expect(created.summary.startsWith('Created strategies/new.py')).toBe(true)
    expect(created.created).toBe(true)
  })

  it('summarizes bash and search tools', () => {
    expect(describeTool('Bash', { command: 'npm test' }, 'ok', true).summary).toBe('Ran `npm test` · exit 0')
    expect(describeTool('Bash', { command: 'npm test' }, 'no', false).summary).toContain('failed')
    expect(describeTool('Grep', { pattern: 'FVG' }).summary).toBe('Searched "FVG"')
    expect(describeTool('Read', { file_path: 'indicators/ema.py' }).summary).toBe('Read indicators/ema.py')
    expect(describeTool('WebFetch', { url: 'https://example.com' }).summary).toBe('Used WebFetch')
  })
})

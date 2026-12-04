import { describe, expect, it } from 'vitest'
import { classifyError, errorStatus, statusDotClass, statusText } from './scriptStatus'

const SYNTAX_TB = `Traceback (most recent call last):
  File "/x/runner.py", line 120, in loaded_script
    code = compile(source, str(p), "exec")
  File "/x/ema.py", line 4
    return {'lines': [
                     ^
SyntaxError: '[' was never closed
`
const RUNTIME_TB = `Traceback (most recent call last):
  File "/x/ema.py", line 9, in compute
    raise RuntimeError("boom")
RuntimeError: boom
`

describe('script status', () => {
  it('maps every state to the exact pill text', () => {
    expect(statusText({ kind: 'idle' })).toBe('Idle')
    expect(statusText({ kind: 'running' })).toBe('Running...')
    expect(statusText({ kind: 'synced', ms: 42 })).toBe('Synced 42ms')
    expect(statusText({ kind: 'synced', ms: 41.6 })).toBe('Synced 42ms')
    expect(statusText(errorStatus(SYNTAX_TB))).toBe('Syntax Error')
    expect(statusText(errorStatus(RUNTIME_TB))).toBe('Runtime Error')
  })

  it('classifies syntax-type errors from the traceback', () => {
    expect(classifyError(SYNTAX_TB)).toBe('syntax')
    expect(classifyError("IndentationError: unexpected indent\n")).toBe('syntax')
    expect(classifyError('TabError: inconsistent use of tabs\n')).toBe('syntax')
    expect(classifyError(RUNTIME_TB)).toBe('runtime')
    expect(classifyError('ValueError: invalid syntax in config\n')).toBe('runtime')
    expect(classifyError('ParamError: unknown parameter(s) [x]')).toBe('runtime')
    expect(classifyError('')).toBe('runtime')
  })

  it('error status carries the traceback', () => {
    const s = errorStatus(RUNTIME_TB)
    expect(s).toMatchObject({ kind: 'error', errorType: 'runtime', traceback: RUNTIME_TB })
  })

  it('dot colors differ per state', () => {
    const classes = [
      statusDotClass({ kind: 'idle' }),
      statusDotClass({ kind: 'running' }),
      statusDotClass({ kind: 'synced', ms: 1 }),
      statusDotClass(errorStatus('X'))
    ]
    expect(new Set(classes).size).toBe(4)
  })
})

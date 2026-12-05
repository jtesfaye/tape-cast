import { describe, expect, it } from 'vitest'
import { errorLineFor } from './errorLine'

const SCRIPT = '/repo/indicators/ema.py'
const RUNTIME = `Traceback (most recent call last):
  File "/repo/python/workshop/indicators/runner.py", line 133, in run_on_frame
    result = compute(df, params)
  File "/repo/indicators/ema.py", line 14, in compute
    x = helper(df)
  File "/repo/indicators/ema.py", line 9, in helper
    raise ValueError("bad")
ValueError: bad
`
const SYNTAX = `Traceback (most recent call last):
  File "/repo/python/workshop/indicators/runner.py", line 70, in loaded_script
    code = compile(source, str(p), "exec")
  File "/repo/indicators/ema.py", line 4
    return {'lines': [
                     ^
SyntaxError: '[' was never closed
`

describe('errorLineFor', () => {
  it('takes the innermost frame inside this script', () => {
    expect(errorLineFor(RUNTIME, SCRIPT)).toBe(9)
  })

  it('finds the line of a SyntaxError (no "in <fn>" suffix)', () => {
    expect(errorLineFor(SYNTAX, SCRIPT)).toBe(4)
  })

  it('null when the traceback is about another file, empty, or there is no script', () => {
    expect(errorLineFor(RUNTIME, '/repo/indicators/rsi.py')).toBeNull()
    expect(errorLineFor('ValueError: nope', SCRIPT)).toBeNull()
    expect(errorLineFor(null, SCRIPT)).toBeNull()
    expect(errorLineFor(RUNTIME, null)).toBeNull()
  })

  it('treats /private/var and /var as the same path (macOS temp dirs) and handles spaces', () => {
    const tb = 'File "/private/var/folders/x/T/my scripts/a.py", line 7, in compute\nValueError: x'
    expect(errorLineFor(tb, '/var/folders/x/T/my scripts/a.py')).toBe(7)
    expect(errorLineFor(tb.replace('/private', ''), '/private/var/folders/x/T/my scripts/a.py')).toBe(7)
  })
})

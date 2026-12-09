import { describe, expect, it } from 'vitest'
import { findScriptRefs, safeHttpUrl } from './paths'

describe('script refs and links', () => {
  it('finds indicator and strategy references with an optional line', () => {
    const refs = findScriptRefs('See indicators/ema.py and strategies/foo.py:42, not indicators/../secret.py')
    expect(refs.map((r) => r.raw)).toEqual(['indicators/ema.py', 'strategies/foo.py:42'])
    expect(refs[1].line).toBe(42)
  })

  it('allows only http(s) links', () => {
    expect(safeHttpUrl('https://example.com/a')).toBe('https://example.com/a')
    expect(safeHttpUrl('http://example.com')).toBe('http://example.com/')
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull()
    expect(safeHttpUrl('data:text/html,hi')).toBeNull()
    expect(safeHttpUrl('//example.com')).toBeNull()
  })
})

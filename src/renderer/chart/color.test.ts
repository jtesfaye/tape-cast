import { describe, expect, it } from 'vitest'
import { contrastText, parseColor, withOpacity } from './color'

describe('color helpers', () => {
  it('parses hex, rgb and rgba', () => {
    expect(parseColor('#3b82f6')).toEqual({ r: 59, g: 130, b: 246, a: 1 })
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
    expect(parseColor('#ff000080')?.a).toBeCloseTo(0.502, 2)
    expect(parseColor('rgba(16, 185, 129, 0.18)')).toEqual({ r: 16, g: 185, b: 129, a: 0.18 })
    expect(parseColor('rgb(1 2 3 / 50%)')).toEqual({ r: 1, g: 2, b: 3, a: 0.5 })
    expect(parseColor('orange')).toBeNull()
  })

  it('withOpacity multiplies alpha; passes unknown formats through', () => {
    expect(withOpacity('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)')
    expect(withOpacity('rgba(0, 0, 0, 0.4)', 0.5)).toBe('rgba(0, 0, 0, 0.2)')
    expect(withOpacity('#ff0000', 1)).toBe('#ff0000')
    expect(withOpacity('orange', 0.3)).toBe('orange')
    expect(withOpacity('#ff0000', 0)).toBe('rgba(255, 0, 0, 0)')
  })

  it('contrastText picks black on light and white on dark', () => {
    expect(contrastText('#f59e0b')).toBe('#111111')
    expect(contrastText('#1e3a8a')).toBe('#ffffff')
    expect(contrastText('papayawhip')).toBe('#ffffff')
  })
})

import { describe, expect, it } from 'vitest'
import type { ParamSpecInfo } from '@shared/types'
import { effectiveValue, formatNumber, isOverridden, parseNumberInput, stepFor } from './paramInput'

const spec = (over: Partial<ParamSpecInfo>): ParamSpecInfo => ({
  name: 'length', default: 20, type: 'int', min: 2, max: 200, step: 1, choices: null, label: 'EMA length', ...over
})

describe('parseNumberInput', () => {
  it('int: rounds and clamps to min/max', () => {
    const s = spec({})
    expect(parseNumberInput(s, '50')).toBe(50)
    expect(parseNumberInput(s, '7.6')).toBe(8)
    expect(parseNumberInput(s, '1')).toBe(2)
    expect(parseNumberInput(s, '9999')).toBe(200)
    expect(parseNumberInput(s, '-5')).toBe(2)
  })

  it('float: keeps decimals, clamps', () => {
    const s = spec({ type: 'float', min: 0.5, max: 5, step: 0.25 })
    expect(parseNumberInput(s, '1.75')).toBe(1.75)
    expect(parseNumberInput(s, '.6')).toBe(0.6)
    expect(parseNumberInput(s, '1e0')).toBe(1)
    expect(parseNumberInput(s, '0.1')).toBe(0.5)
  })

  it('incomplete / invalid text is null (the field keeps what the user typed)', () => {
    const s = spec({})
    for (const bad of ['', ' ', '-', '1e', 'abc', '1,5', '--3', 'NaN', 'Infinity']) {
      expect(parseNumberInput(s, bad)).toBeNull()
    }
  })

  it('no min/max: unbounded', () => {
    expect(parseNumberInput(spec({ min: null, max: null }), '-1000')).toBe(-1000)
  })
})

describe('param helpers', () => {
  it('stepFor', () => {
    expect(stepFor(spec({ step: 5 }))).toBe(5)
    expect(stepFor(spec({ step: null }))).toBe(1)
    expect(stepFor(spec({ type: 'float', step: null }))).toBe(0.01)
  })

  it('effectiveValue / isOverridden', () => {
    const s = spec({})
    expect(effectiveValue(s, {})).toBe(20)
    expect(effectiveValue(s, { length: 50 })).toBe(50)
    expect(isOverridden(s, { length: 50 })).toBe(true)
    expect(isOverridden(s, { length: 20 })).toBe(false) // equal to the default is not "modified"
    expect(isOverridden(s, {})).toBe(false)
  })

  it('formatNumber hides float noise', () => {
    expect(formatNumber(0.1 + 0.2)).toBe('0.3')
    expect(formatNumber(25)).toBe('25')
  })
})

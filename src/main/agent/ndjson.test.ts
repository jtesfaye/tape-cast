import { describe, expect, it } from 'vitest'
import { NdjsonReader } from './ndjson'

describe('NDJSON reader', () => {
  it('reassembles split and merged chunks and skips invalid lines', () => {
    const reader = new NdjsonReader()
    expect(reader.push('{"a":')).toEqual([])
    expect(reader.push('1}\n{"b":2}\n{"c":')).toEqual([{ a: 1 }, { b: 2 }])
    expect(reader.push('3}\r\nnot-json\n')).toEqual([{ c: 3 }, { type: 'invalid', raw: 'not-json' }])
    expect(reader.flush()).toEqual([])
    expect(reader.push('{"d":4}')).toEqual([])
    expect(reader.flush()).toEqual([{ d: 4 }])
  })

  it('drops a single enormous line instead of growing without bound', () => {
    const reader = new NdjsonReader()
    const out = reader.push('x'.repeat(8_000_001))
    expect(out[0]).toMatchObject({ type: 'invalid' })
  })
})

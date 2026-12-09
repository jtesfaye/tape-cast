import { describe, expect, it } from 'vitest'
import { parseInlines, parseMarkdown, stripHtml } from './markdown'

describe('markdown sanitizer', () => {
  it('does not keep raw HTML or javascript: links', () => {
    expect(stripHtml('<script>alert(1)</script>')).not.toContain('<script>')
    const blocks = parseMarkdown('# Title\n\n<script>alert(1)</script>\n\n[click](javascript:alert(1))\n\n[ok](https://example.com)')
    const dumped = JSON.stringify(blocks)
    expect(dumped).not.toContain('<script>')
    expect(dumped).not.toContain('"href":"javascript:')
    expect(dumped).toContain('https://example.com/')
    const inlines = parseInlines('see indicators/ema.py:12')
    expect(inlines).toContainEqual({ type: 'file', text: 'indicators/ema.py:12', path: 'indicators/ema.py', line: 12 })
  })

  it('parses fences, lists, tasks and tables', () => {
    const blocks = parseMarkdown(
      ['```python', 'print(1)', '```', '', '- [x] done', '- plain', '', '| a | b |', '| --- | --- |', '| 1 | 2 |'].join('\n')
    )
    expect(blocks.map((b) => b.type)).toEqual(['code', 'list', 'table'])
    expect(blocks[0]).toMatchObject({ type: 'code', lang: 'python', text: 'print(1)' })
    expect(blocks[1]).toMatchObject({ type: 'list', items: [{ task: true, checked: true }, { inlines: [{ type: 'text', text: 'plain' }] }] })
  })
})

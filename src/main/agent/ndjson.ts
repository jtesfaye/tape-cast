const MAX_LINE = 8_000_000

export interface NdjsonInvalid {
  type: 'invalid'
  raw: string
}

/** Incremental NDJSON reader. Split chunks, merged lines, and invalid JSON are all safe. */
export class NdjsonReader {
  private buf = ''

  push(chunk: string): unknown[] {
    this.buf += chunk
    if (this.buf.length > MAX_LINE && !this.buf.includes('\n')) {
      const raw = this.buf.slice(0, 200)
      this.buf = ''
      return [{ type: 'invalid', raw, reason: 'line too long' }]
    }
    const lines = this.buf.split(/\r?\n/)
    this.buf = lines.pop() ?? ''
    return lines.flatMap((line) => this.parse(line))
  }

  flush(): unknown[] {
    if (!this.buf.trim()) {
      this.buf = ''
      return []
    }
    const out = this.parse(this.buf)
    this.buf = ''
    return out
  }

  private parse(line: string): unknown[] {
    const trimmed = line.trim()
    if (!trimmed) return []
    try {
      return [JSON.parse(trimmed) as unknown]
    } catch {
      return [{ type: 'invalid', raw: trimmed.slice(0, 500) }]
    }
  }
}

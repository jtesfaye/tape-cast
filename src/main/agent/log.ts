import { appendFileSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

const NAME = /^agent-\d{4}-\d{2}-\d{2}\.ndjson$/

/** Raw provider lines for debugging. Rolling, 5 files. Not written at info level. */
export function appendAgentLog(dir: string, line: string, now = new Date()): void {
  mkdirSync(dir, { recursive: true })
  const day = now.toISOString().slice(0, 10)
  appendFileSync(join(dir, `agent-${day}.ndjson`), `${line.replace(/\r?\n$/, '')}\n`)
  const files = readdirSync(dir)
    .filter((n) => NAME.test(n))
    .map((n) => ({ n, m: statSync(join(dir, n)).mtimeMs }))
    .sort((a, b) => b.m - a.m)
  for (const extra of files.slice(5)) unlinkSync(join(dir, extra.n))
}

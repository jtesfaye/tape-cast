export interface ScriptRef {
  raw: string
  path: string
  line: number | null
  start: number
  end: number
}

const REF = /(?<![\w./])((?:indicators|strategies)\/[A-Za-z0-9_.-]+\.py)(?::(\d+))?/g

/** Workspace script references inside assistant text. Segments containing `..` cannot match. */
export function findScriptRefs(text: string): ScriptRef[] {
  const out: ScriptRef[] = []
  for (const m of text.matchAll(REF)) {
    const path = m[1]
    if (!path) continue
    const line = m[2] ? Number(m[2]) : null
    const start = m.index ?? 0
    const raw = line == null ? path : `${path}:${m[2]}`
    out.push({ raw, path, line, start, end: start + raw.length })
  }
  return out
}

const HTTP = /^https?:\/\//i

/** http(s) only. javascript:, data:, and protocol-relative URLs are rejected. */
export function safeHttpUrl(url: string): string | null {
  const t = url.trim()
  if (!HTTP.test(t)) return null
  try {
    const u = new URL(t)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.toString()
  } catch {
    return null
  }
}

/** Tiny CSS color helpers (hex / rgb() / rgba()); anything else is passed through unchanged. */

export interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

export function parseColor(input: string): Rgba | null {
  const c = input.trim()
  let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(c)
  if (m) {
    let h = m[1]
    if (h.length <= 4) h = [...h].map((x) => x + x).join('')
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16)
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 }
  }
  m = /^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(c)
  if (m) {
    const ch = (s: string) => (s.endsWith('%') ? (parseFloat(s) / 100) * 255 : parseFloat(s))
    const al = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
    return { r: Math.round(ch(m[1])), g: Math.round(ch(m[2])), b: Math.round(ch(m[3])), a: al }
  }
  return null
}

/** Multiply a color's alpha by `k` (0..1). Unparseable colors (names, hsl) are returned unchanged. */
export function withOpacity(color: string, k: number): string {
  if (k >= 1) return color
  const p = parseColor(color)
  if (!p) return color
  const a = Math.max(0, Math.min(1, p.a * k))
  return `rgba(${p.r}, ${p.g}, ${p.b}, ${+a.toFixed(3)})`
}

/** Readable text color (black/white) on a background color. */
export function contrastText(background: string): string {
  const p = parseColor(background)
  if (!p) return '#ffffff'
  const lum = (0.299 * p.r + 0.587 * p.g + 0.114 * p.b) / 255
  return lum > 0.6 ? '#111111' : '#ffffff'
}

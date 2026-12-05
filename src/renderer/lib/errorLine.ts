/** macOS temp dirs are symlinked (/var -> /private/var): Python may print either form. */
function norm(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/private(?=\/(?:var|tmp|etc)\/)/, '')
}

/**
 * The line of `scriptPath` a traceback points at: the innermost (last) `File "<script>", line N` frame that
 * belongs to this script. SyntaxErrors have exactly one such frame (the compile step). null if the traceback
 * does not mention the script (e.g. the error is in a helper module or in the runner).
 */
export function errorLineFor(traceback: string | null | undefined, scriptPath: string | null): number | null {
  if (!traceback || !scriptPath) return null
  const target = norm(scriptPath)
  let line: number | null = null
  for (const m of traceback.matchAll(/File "([^"]+)", line (\d+)/g)) {
    if (norm(m[1]) === target) line = Number(m[2])
  }
  return line
}

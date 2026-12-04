/** Status of the active indicator script, shown in the top-bar pill. */
export type ScriptStatus =
  | { kind: 'idle' }
  | { kind: 'running' }
  /** `ms` = round trip from the trigger (file save / click) until the output was applied */
  | { kind: 'synced'; ms: number }
  | { kind: 'error'; errorType: 'syntax' | 'runtime'; traceback: string }

export const IDLE: ScriptStatus = { kind: 'idle' }

/** SyntaxError / IndentationError / TabError on the traceback's last line -> 'syntax'. */
export function classifyError(traceback: string): 'syntax' | 'runtime' {
  const last = traceback.trim().split('\n').pop() ?? ''
  return /^(?:[\w.]+\.)?(SyntaxError|IndentationError|TabError)\b/.test(last) ? 'syntax' : 'runtime'
}

export function errorStatus(traceback: string): ScriptStatus {
  return { kind: 'error', errorType: classifyError(traceback), traceback }
}

/** Exact texts: Idle | Running... | Synced 42ms | Syntax Error | Runtime Error */
export function statusText(s: ScriptStatus): string {
  switch (s.kind) {
    case 'idle':
      return 'Idle'
    case 'running':
      return 'Running...'
    case 'synced':
      return `Synced ${Math.round(s.ms)}ms`
    case 'error':
      return s.errorType === 'syntax' ? 'Syntax Error' : 'Runtime Error'
  }
}

/** Tailwind background class of the status dot. */
export function statusDotClass(s: ScriptStatus): string {
  switch (s.kind) {
    case 'idle':
      return 'bg-muted/60'
    case 'running':
      return 'bg-amber-400 animate-pulse'
    case 'synced':
      return 'bg-emerald-500'
    case 'error':
      return 'bg-red-500'
  }
}

import type { ParamMap, Timeframe } from '@shared/types'

/** Last non-empty traceback line = the exception message (shown as the toast's one-line summary). */
export function errorHeadline(traceback: string): string {
  return traceback.trim().split('\n').pop() ?? ''
}

export interface AgentReportInput {
  scriptPath: string | null
  timeframe: Timeframe | null
  datasetPath?: string | null
  params: ParamMap
  traceback: string
  /** injectable for tests */
  now?: Date
}

/**
 * Plain-text bug report meant to be pasted to a coding agent (Claude Code, Cursor, ...): which script, on
 * what data, with which parameters, and the full traceback.
 */
export function formatAgentReport(i: AgentReportInput): string {
  const lines = [
    'Backtest Workshop: indicator script error',
    `Script: ${i.scriptPath ?? '(none)'}`,
    `Timeframe: ${i.timeframe ?? '(unknown)'}`
  ]
  if (i.datasetPath) lines.push(`Dataset: ${i.datasetPath}`)
  lines.push(
    `Parameters: ${JSON.stringify(i.params)}`,
    `Time: ${(i.now ?? new Date()).toISOString()}`,
    '',
    'Contract: the script defines PARAMS (optional dict) and compute(df, params) returning',
    '{"lines": [...], "zones": [...], "horizontal_levels": [...], "markers": [...]} (see indicators/README.md).',
    '',
    'Traceback:',
    i.traceback.trim()
  )
  return lines.join('\n')
}

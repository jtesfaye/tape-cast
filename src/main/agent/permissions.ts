import { randomUUID } from 'node:crypto'
import type { PermissionDecision } from '../../shared/agent'

/**
 * Reply the CLI waits on for `--permission-prompt-tool stdio`.
 * Allow was verified against Claude Code 2.1.x. Deny follows the same envelope with
 * `behavior: "deny"` (the Agent SDK's PermissionResult); the live-check script re-checks it.
 */
export function permissionControlResponse(
  requestId: string,
  decision: PermissionDecision,
  originalInput: unknown,
  suggestions?: unknown[]
): string {
  const response = decision.allow
    ? {
        behavior: 'allow' as const,
        updatedInput: originalInput ?? {},
        ...(decision.remember && suggestions && suggestions.length ? { updatedPermissions: suggestions } : {})
      }
    : {
        behavior: 'deny' as const,
        message: (decision.message ?? 'Denied by the user').slice(0, 500)
      }
  return JSON.stringify({
    type: 'control_response',
    response: {
      subtype: 'success',
      request_id: requestId,
      response
    }
  })
}

export function interruptControlRequest(requestId: string = randomUUID()): { id: string; line: string } {
  return {
    id: requestId,
    line: JSON.stringify({
      type: 'control_request',
      request_id: requestId,
      request: { subtype: 'interrupt' }
    })
  }
}

export function userTurnLine(text: string): string {
  return JSON.stringify({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text }] }
  })
}

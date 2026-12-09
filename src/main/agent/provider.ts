import type { AgentCapabilities, AgentDetectResult, AgentEvent, AgentRunOptions, PermissionDecision, SendTurn } from '../../shared/agent'

export type Unsubscribe = () => void

/** One live agent process (or mock) for one chat session. */
export interface AgentRun {
  readonly agentSessionId: Promise<string>
  send(turn: SendTurn): void
  interrupt(): Promise<void>
  respondPermission(requestId: string, decision: PermissionDecision): void
  onEvent(cb: (event: AgentEvent) => void): Unsubscribe
  close(): Promise<void>
}

/**
 * Swappable coding agent. The UI talks to sessions, never to a concrete provider.
 * `mock` is the only provider tests and smoke runs use. `claude-code` shells out to the
 * user's own logged-in `claude` CLI and never sees credentials.
 */
export interface AgentProvider {
  readonly id: string
  readonly label: string
  capabilities(): AgentCapabilities
  detect(): Promise<AgentDetectResult>
  start(opts: AgentRunOptions): AgentRun
}

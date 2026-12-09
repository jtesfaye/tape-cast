import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { homedir } from 'node:os'
import { CLAUDE_EFFORTS, CLAUDE_MODELS, type AgentCapabilities, type AgentEvent, type AgentRunOptions, type PermissionDecision, type SendTurn } from '../../shared/agent'
import { terminalEnv } from '../terminalEnv'
import { buildClaudeArgs, spawnPlan } from './claudeArgv'
import { locateClaude } from './claudeLocate'
import { NdjsonReader } from './ndjson'
import { ClaudeNormalizer } from './normalizer'
import { interruptControlRequest, permissionControlResponse, userTurnLine } from './permissions'
import type { AgentProvider, AgentRun, Unsubscribe } from './provider'

export interface ClaudeSpawn {
  (file: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; stdio: ['pipe', 'pipe', 'pipe'] }): ChildProcess
}

export interface ClaudeCodeDeps {
  spawn?: ClaudeSpawn
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  home?: string
  locate?: () => string | null
  /** How long to wait for the CLI to honor an interrupt before the process is killed. */
  interruptMs?: number
  log?: (line: string) => void
  comSpec?: string
}

/**
 * Drives the installed `claude` CLI in headless stream-json mode.
 * One child per run, spawned on the first send, cwd = workspace root.
 * The executable is resolved in main; it is never taken from renderer input.
 */
export class ClaudeCodeProvider implements AgentProvider {
  readonly id = 'claude-code'
  readonly label = 'Claude Code'

  constructor(private deps: ClaudeCodeDeps = {}) {}

  capabilities(): AgentCapabilities {
    return {
      resume: true,
      interrupt: true,
      permissions: true,
      modelPicker: true,
      effortPicker: true,
      images: true,
      models: [...CLAUDE_MODELS],
      efforts: [...CLAUDE_EFFORTS]
    }
  }

  command(): string | null {
    if (this.deps.locate) return this.deps.locate()
    return locateClaude({
      platform: this.deps.platform ?? process.platform,
      env: this.deps.env ?? process.env,
      home: this.deps.home ?? homedir()
    })
  }

  async detect() {
    const capabilities = this.capabilities()
    const command = this.command()
    if (!command) {
      return { id: this.id, label: this.label, available: false, detail: 'claude CLI not found', capabilities }
    }
    try {
      const version = (await this.runOnce(command, ['--version'], 8_000)).stdout.trim().split('\n')[0]
      let loggedIn: boolean | undefined
      try {
        const auth = await this.runOnce(command, ['auth', 'status'], 8_000)
        const text = `${auth.stdout}\n${auth.stderr}`
        if (/logged in|apiKeySource/i.test(text)) loggedIn = !/not logged|expired/i.test(text)
      } catch {
        loggedIn = undefined
      }
      return { id: this.id, label: this.label, available: true, version: version || undefined, loggedIn, capabilities }
    } catch (e) {
      return {
        id: this.id,
        label: this.label,
        available: false,
        detail: e instanceof Error ? e.message : String(e),
        capabilities
      }
    }
  }

  start(opts: AgentRunOptions): AgentRun {
    return new ClaudeRun(this, opts, this.deps)
  }

  private runOnce(command: string, args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string; code: number | null }> {
    const spawn = this.deps.spawn ?? nodeSpawn
    const platform = this.deps.platform ?? process.platform
    const plan = spawnPlan(platform, command, args, this.deps.comSpec)
    const env = terminalEnv(this.deps.env ?? process.env, this.deps.home ?? homedir(), platform)
    return new Promise((resolve, reject) => {
      const child = spawn(plan.file, plan.args, { cwd: process.cwd(), env, stdio: ['pipe', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill('SIGTERM')
        reject(new Error('claude timed out'))
      }, timeoutMs)
      child.stdout?.on('data', (d: Buffer | string) => {
        stdout += String(d)
      })
      child.stderr?.on('data', (d: Buffer | string) => {
        stderr += String(d)
      })
      child.on('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })
      child.on('exit', (code) => {
        clearTimeout(timer)
        if (code === 0) resolve({ stdout, stderr, code })
        else reject(new Error(stderr.trim() || stdout.trim() || `claude exited ${code ?? 'signal'}`))
      })
    })
  }
}

class ClaudeRun implements AgentRun {
  readonly agentSessionId: Promise<string>
  private resolveId: (id: string) => void = () => undefined
  private rejectId: (err: Error) => void = () => undefined
  private idSettled = false
  private listeners = new Set<(event: AgentEvent) => void>()
  private child: ChildProcess | null = null
  private reader = new NdjsonReader()
  private normalizer = new ClaudeNormalizer()
  private answered = new Set<string>()
  private pending = new Map<string, { input: unknown; suggestions?: unknown[] }>()
  private turnOpen = false
  private killedByUs = false
  private closed = false
  private interruptWait: (() => void) | null = null

  constructor(
    private provider: ClaudeCodeProvider,
    private opts: AgentRunOptions,
    private deps: ClaudeCodeDeps
  ) {
    this.agentSessionId = new Promise((resolve, reject) => {
      this.resolveId = resolve
      this.rejectId = reject
    })
    void this.agentSessionId.catch(() => undefined)
  }

  send(turn: SendTurn): void {
    if (this.closed) return
    try {
      this.ensure()
    } catch (e) {
      this.emit({ type: 'error', kind: 'protocol', message: e instanceof Error ? e.message : String(e) })
      return
    }
    if (!this.child) return
    this.turnOpen = true
    this.write(userTurnLine(turn.text))
  }

  async interrupt(): Promise<void> {
    if (!this.child) {
      this.turnOpen = false
      this.emit({ type: 'interrupted' })
      return
    }
    const req = interruptControlRequest()
    this.write(req.line)
    const ms = this.deps.interruptMs ?? 2_000
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.interruptWait = null
        this.killedByUs = true
        this.child?.kill('SIGTERM')
        resolve()
      }, ms)
      this.interruptWait = () => {
        clearTimeout(timer)
        this.interruptWait = null
        resolve()
      }
    })
    this.turnOpen = false
    this.emit({ type: 'interrupted' })
  }

  respondPermission(requestId: string, decision: PermissionDecision): void {
    if (this.answered.has(requestId)) return
    const pending = this.pending.get(requestId)
    if (!pending) return
    this.answered.add(requestId)
    this.pending.delete(requestId)
    this.write(permissionControlResponse(requestId, decision, pending.input, pending.suggestions))
  }

  onEvent(cb: (event: AgentEvent) => void): Unsubscribe {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  async close(): Promise<void> {
    this.closed = true
    this.killedByUs = true
    this.turnOpen = false
    const child = this.child
    this.child = null
    if (child && !child.killed) child.kill('SIGTERM')
    if (!this.idSettled) {
      this.idSettled = true
      this.rejectId(new Error('closed'))
    }
  }

  private ensure(): void {
    if (this.child) return
    const command = this.provider.command()
    if (!command) {
      this.emit({ type: 'error', kind: 'cli_missing', message: 'claude CLI not found. Install Claude Code and log in with `claude`.' })
      return
    }
    const args = buildClaudeArgs({
      resumeId: this.opts.resumeId,
      model: this.opts.model,
      effort: this.opts.effort,
      allowedTools: this.opts.permission.allowedTools
    })
    const plan = spawnPlan(this.deps.platform ?? process.platform, command, args, this.deps.comSpec)
    const spawn = this.deps.spawn ?? nodeSpawn
    const env = terminalEnv(this.deps.env ?? process.env, this.deps.home ?? homedir(), this.deps.platform ?? process.platform)
    const child = spawn(plan.file, plan.args, { cwd: this.opts.cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
    this.child = child
    this.killedByUs = false
    const stdout = child.stdout as (NodeJS.ReadableStream & { setEncoding?: (enc: string) => void }) | null
    stdout?.setEncoding?.('utf8')
    stdout?.on('data', (d: string | Buffer) => this.onChunk(String(d)))
    child.stderr?.on('data', (d: Buffer | string) => this.deps.log?.(`stderr ${String(d).slice(0, 500)}`))
    child.on('error', (err) => this.fail(err.message))
    child.on('exit', (code) => this.onExit(code))
  }

  private onChunk(chunk: string): void {
    for (const raw of this.reader.push(chunk)) this.onRaw(raw)
  }

  private onRaw(raw: unknown): void {
    try {
      this.deps.log?.(JSON.stringify(raw))
    } catch {
      // logging must not break the turn
    }
    for (const event of this.normalizer.push(raw)) {
      if (event.type === 'session' && event.agentSessionId && !this.idSettled) {
        this.idSettled = true
        this.resolveId(event.agentSessionId)
      }
      if (event.type === 'permission_request') {
        this.pending.set(event.requestId, { input: event.input, suggestions: event.suggestions })
      }
      if (event.type === 'turn_done' || event.type === 'error') {
        this.turnOpen = false
        this.interruptWait?.()
      }
      this.emit(event)
    }
  }

  private onExit(code: number | null): void {
    this.child = null
    for (const raw of this.reader.flush()) this.onRaw(raw)
    this.interruptWait?.()
    if (this.killedByUs || this.closed) return
    if (this.turnOpen) this.fail(`claude exited (${code ?? 'signal'})`)
    else if (!this.idSettled) {
      this.idSettled = true
      this.rejectId(new Error(`claude exited (${code ?? 'signal'})`))
    }
  }

  private fail(message: string): void {
    this.turnOpen = false
    if (!this.idSettled) {
      this.idSettled = true
      this.rejectId(new Error(message))
    }
    this.emit({ type: 'error', kind: 'crash', message })
  }

  private write(line: string): void {
    this.child?.stdin?.write(`${line}\n`)
  }

  private emit(event: AgentEvent): void {
    if (this.closed && event.type !== 'error') return
    for (const cb of this.listeners) cb(event)
  }
}

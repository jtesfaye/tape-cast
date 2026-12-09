import {
  MAX_MESSAGE_CHARS,
  isPermissionMode,
  type ChipState,
  type PermissionDecision,
  type SendMessageRequest,
  type SessionOptionsPatch
} from '../../shared/agent'

export function requireId(value: unknown, label = 'id'): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 128 || /[\s"'\\/]/.test(value)) {
    throw new Error(`invalid ${label}`)
  }
  return value
}

export function requireText(value: unknown): string {
  if (typeof value !== 'string') throw new Error('message must be text')
  if (value.length > MAX_MESSAGE_CHARS) throw new Error('message is too long')
  return value
}

export function requireChips(value: unknown): ChipState {
  const row = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    chart: row.chart === true,
    script: row.script === true,
    lastRun: row.lastRun === true,
    lastError: row.lastError === true,
    screenshot: row.screenshot === true
  }
}

export function requireSend(value: unknown): SendMessageRequest {
  const row = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const contextText = typeof row.contextText === 'string' ? row.contextText : ''
  const text = requireText(row.text)
  if (text.length + contextText.length > MAX_MESSAGE_CHARS) throw new Error('message is too long')
  const attachments = Array.isArray(row.attachments)
    ? row.attachments.slice(0, 8).flatMap((item) => {
        const a = item as { path?: unknown; name?: unknown }
        if (typeof a.path !== 'string' || !a.path || a.path.length > 1024) return []
        return [{ path: a.path, name: typeof a.name === 'string' ? a.name.slice(0, 200) : 'file' }]
      })
    : []
  return { sessionId: requireId(row.sessionId, 'session'), text, chips: requireChips(row.chips), contextText, attachments }
}

export function requireDecision(value: unknown): PermissionDecision {
  const row = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    allow: row.allow === true,
    remember: row.remember === true,
    message: typeof row.message === 'string' ? row.message.slice(0, 500) : undefined
  }
}

export function requireOptions(value: unknown): SessionOptionsPatch {
  const row = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const patch: SessionOptionsPatch = {}
  if ('model' in row) patch.model = row.model == null ? null : requireToken(row.model, 'model')
  if ('effort' in row) patch.effort = row.effort == null ? null : requireToken(row.effort, 'effort')
  if ('permissionMode' in row) {
    if (!isPermissionMode(row.permissionMode)) throw new Error('invalid permission mode')
    patch.permissionMode = row.permissionMode
  }
  return patch
}

function requireToken(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._:@/\\+-]{1,160}$/.test(value) || value.startsWith('-')) {
    throw new Error(`invalid ${label}`)
  }
  return value
}

export function decodePngDataUrl(dataUrl: unknown): Buffer | null {
  if (typeof dataUrl !== 'string') return null
  const match = /^data:image\/png;base64,([a-z0-9+/=\s]+)$/i.exec(dataUrl)
  if (!match) return null
  const bytes = Buffer.from(match[1].replace(/\s/g, ''), 'base64')
  if (bytes.length < 8 || bytes.length > 8_000_000) return null
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return null
  return bytes
}

import type { IpcMain } from 'electron'
import { IPC } from '../../shared/ipc'
import { safeHttpUrl } from '../../shared/paths'
import type { SessionManager } from './sessionManager'
import { decodePngDataUrl, requireDecision, requireId, requireOptions, requireSend } from './validate'

/** Binds agent:* channels. Every payload is checked before it reaches the session manager. */
export function registerAgentIpc(ipc: Pick<IpcMain, 'handle'>, manager: SessionManager): void {
  ipc.handle(IPC.detectAgents, () => manager.detect())
  ipc.handle(IPC.listSessions, () => manager.list())
  ipc.handle(IPC.loadSession, (_e, id: unknown) => {
    const file = manager.load(requireId(id, 'session'))
    if (!file) throw new Error('session not found')
    return file
  })
  ipc.handle(IPC.createSession, (_e, provider: unknown) =>
    manager.create(typeof provider === 'string' && /^[a-z0-9-]{1,32}$/.test(provider) ? provider : undefined)
  )
  ipc.handle(IPC.renameSession, (_e, id: unknown, title: unknown) =>
    manager.rename(requireId(id, 'session'), String(title ?? '').slice(0, 80))
  )
  ipc.handle(IPC.deleteSession, async (_e, raw: unknown) => {
    const id = requireId(raw, 'session')
    await manager.delete(id)
    return { trashedId: id }
  })
  ipc.handle(IPC.restoreSession, (_e, id: unknown) => manager.restore(requireId(id, 'session')))
  ipc.handle(IPC.pinSession, (_e, id: unknown, pinned: unknown) => manager.pin(requireId(id, 'session'), pinned === true))
  ipc.handle(IPC.searchSessions, (_e, query: unknown) => manager.search(typeof query === 'string' ? query.slice(0, 200) : ''))
  ipc.handle(IPC.sendMessage, (_e, req: unknown) => {
    manager.send(requireSend(req))
  })
  ipc.handle(IPC.interruptAgent, async (_e, id: unknown) => {
    await manager.interrupt(requireId(id, 'session'))
  })
  ipc.handle(IPC.respondPermission, (_e, id: unknown, requestId: unknown, decision: unknown) => {
    manager.respondPermission(requireId(id, 'session'), requireId(requestId, 'request'), requireDecision(decision))
  })
  ipc.handle(IPC.setSessionOptions, (_e, id: unknown, patch: unknown) =>
    manager.setOptions(requireId(id, 'session'), requireOptions(patch))
  )
  ipc.handle(IPC.resumeSession, (_e, id: unknown) => manager.resume(requireId(id, 'session')))
  ipc.handle(IPC.continueWithSummary, (_e, id: unknown) => manager.continueWithSummary(requireId(id, 'session')))
  ipc.handle(IPC.startFresh, (_e, id: unknown) => manager.startFresh(requireId(id, 'session')))
  ipc.handle(IPC.cancelQueued, (_e, id: unknown, messageId: unknown) => {
    manager.cancelQueued(requireId(id, 'session'), requireId(messageId, 'message'))
  })
  ipc.handle(IPC.noteChartRun, (_e, id: unknown, note: unknown) => {
    const row = note && typeof note === 'object' ? (note as { ok?: unknown; text?: unknown; scriptPath?: unknown }) : {}
    manager.noteChartRun(requireId(id, 'session'), {
      ok: row.ok === true,
      text: typeof row.text === 'string' ? row.text.slice(0, 500) : '',
      scriptPath: typeof row.scriptPath === 'string' ? row.scriptPath.slice(0, 1024) : undefined
    })
  })
  ipc.handle(IPC.getUsage, () => manager.list().usage)
  ipc.handle(IPC.saveAttachment, (_e, sessionId: unknown, dataUrl: unknown) => {
    const bytes = decodePngDataUrl(dataUrl)
    if (!bytes) throw new Error('attachment must be a PNG')
    return { path: manager.savePng(requireId(sessionId, 'session'), bytes) }
  })
  ipc.handle(IPC.openExternal, async (_e, url: unknown) => {
    const safe = typeof url === 'string' ? safeHttpUrl(url) : null
    if (!safe) return false
    await manager.openExternal(safe)
    return true
  })
}

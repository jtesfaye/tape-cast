import { useEffect, useRef, useState } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import type { TerminalExitEvent } from '@shared/ipc'
import {
  TERMINAL_MAX_HEIGHT,
  TERMINAL_MIN_HEIGHT,
  clampTerminalHeight,
  resizeByPointer
} from '@shared/layout'
import { workspace } from '../services'
import { useAppStore } from '../store/useAppStore'
import { useContainerSize } from '../lib/containerSize'
import { terminalKeyAction } from '../lib/terminalKeys'
import { setTerminalTextSource } from '../lib/terminalHandle'
import { TERMINAL_FONT_FAMILY, TERMINAL_FONT_SIZE, xtermTheme } from '../lib/terminalTheme'
import { SplitHandle } from './SplitHandle'

async function pasteInto(term: Terminal): Promise<void> {
  let text = ''
  try {
    text = await workspace.readClipboard()
  } catch {
    try {
      text = await navigator.clipboard.readText()
    } catch {
      return
    }
  }
  if (!text) return
  term.paste(text.length > 1_000_000 ? text.slice(0, 1_000_000) : text)
}

function shellName(path: string): string {
  return path.split(/[/\\]/).pop() || path
}

/**
 * Bottom terminal: xterm.js in the renderer, a pty in the main process (see TerminalSessions).
 * Closing the panel (or quitting) kills the pty. Remounting starts a fresh login shell.
 */
export function TerminalPanel() {
  const theme = useAppStore((s) => s.theme)
  const storedHeight = useAppStore((s) => s.terminalHeight)
  const setTerminalHeight = useAppStore((s) => s.setTerminalHeight)
  const resetTerminalHeight = useAppStore((s) => s.resetTerminalHeight)
  const toggleTerminal = useAppStore((s) => s.toggleTerminal)
  const available = useContainerSize('workspace', 'height')
  const height = clampTerminalHeight(storedHeight, available || undefined)

  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const [epoch, setEpoch] = useState(0)
  const [meta, setMeta] = useState<{ id: string; cwd: string; shell: string } | null>(null)
  const [exited, setExited] = useState<TerminalExitEvent | null>(null)
  const [bootError, setBootError] = useState<string | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const term = new Terminal({
      fontFamily: TERMINAL_FONT_FAMILY,
      fontSize: TERMINAL_FONT_SIZE,
      theme: xtermTheme(useAppStore.getState().theme),
      cursorBlink: true,
      scrollback: 5000,
      macOptionIsMeta: /Mac/.test(navigator.userAgent)
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host)
    termRef.current = term
    setTerminalTextSource({
      text: () => {
        const buf = term.buffer.active
        let out = ''
        for (let i = 0; i < buf.length; i++) out += `${buf.getLine(i)?.translateToString(true) ?? ''}\n`
        return out
      }
    })

    let cancelled = false
    let sessionId: string | null = null
    const pendingIn: { id: string; data: string }[] = []
    const pendingKeys: string[] = []
    const pendingExit: TerminalExitEvent[] = []

    const flushIn = (): void => {
      if (!sessionId) return
      for (const m of pendingIn) if (m.id === sessionId) term.write(m.data)
      pendingIn.length = 0
      for (const d of pendingKeys) void workspace.writeTerminal(sessionId, d)
      pendingKeys.length = 0
      for (const m of pendingExit) if (m.id === sessionId) setExited(m)
      pendingExit.length = 0
    }

    const offData = workspace.onTerminalData((m) => {
      if (cancelled) return
      if (!sessionId) pendingIn.push(m)
      else if (m.id === sessionId) term.write(m.data)
    })
    const offExit = workspace.onTerminalExit((m) => {
      if (cancelled) return
      if (!sessionId) pendingExit.push(m)
      else if (m.id === sessionId) setExited(m)
    })

    term.attachCustomKeyEventHandler((ev) => {
      const action = terminalKeyAction(ev, term.hasSelection())
      if (action === 'copy') {
        if (term.hasSelection()) void workspace.copyToClipboard(term.getSelection())
        return false
      }
      if (action === 'paste') {
        ev.preventDefault()
        void pasteInto(term)
        return false
      }
      return true
    })
    const dataSub = term.onData((data) => {
      if (!sessionId) pendingKeys.push(data)
      else void workspace.writeTerminal(sessionId, data)
    })

    const onContext = (ev: MouseEvent): void => {
      ev.preventDefault()
      void pasteInto(term)
    }
    const onAux = (ev: MouseEvent): void => {
      if (ev.button !== 1) return
      ev.preventDefault()
      void pasteInto(term)
    }
    host.addEventListener('contextmenu', onContext)
    host.addEventListener('auxclick', onAux)

    const resizePty = (): void => {
      if (cancelled || !sessionId) return
      try {
        fit.fit()
      } catch {
        return
      }
      const dims = fit.proposeDimensions()
      if (!dims) return
      void workspace.resizeTerminal(sessionId, dims.cols, dims.rows)
    }
    const ro = new ResizeObserver(() => resizePty())
    ro.observe(host)

    void (async () => {
      try {
        try {
          fit.fit()
        } catch {
          // host has no box yet; the shell still starts at 80×24 and is resized once it does
        }
        const dims = fit.proposeDimensions() ?? { cols: 80, rows: 24 }
        const session = await workspace.openTerminal(dims.cols, dims.rows)
        sessionId = session.id
        if (cancelled) {
          void workspace.closeTerminal(session.id)
          return
        }
        setMeta({ id: session.id, cwd: session.cwd, shell: session.shell })
        flushIn()
        const typed = useAppStore.getState().takeTerminalInput()
        if (typed) void workspace.writeTerminal(session.id, typed)
        resizePty()
        term.focus()
      } catch (e) {
        if (cancelled) return
        const msg = e instanceof Error ? e.message : String(e)
        setBootError(msg)
        term.write(`\r\n\x1b[31m${msg}\x1b[0m\r\n`)
      }
    })()

    return () => {
      cancelled = true
      offData()
      offExit()
      dataSub.dispose()
      ro.disconnect()
      host.removeEventListener('contextmenu', onContext)
      host.removeEventListener('auxclick', onAux)
      setTerminalTextSource(null)
      const id = sessionId
      term.dispose()
      termRef.current = null
      if (id) void workspace.closeTerminal(id)
    }
  }, [epoch])

  useEffect(() => {
    const term = termRef.current
    if (!term) return
    term.options.theme = xtermTheme(theme)
  }, [theme, epoch])

  return (
    <section
      data-testid="terminal-panel"
      data-session={meta?.id ?? ''}
      style={{ height }}
      className="flex shrink-0 flex-col bg-bg"
    >
      <SplitHandle
        orientation="horizontal"
        label="Resize terminal"
        testId="terminal-resize-handle"
        title="Drag to resize the terminal. Double-click to reset."
        value={height}
        min={TERMINAL_MIN_HEIGHT}
        max={TERMINAL_MAX_HEIGHT}
        onDrag={(start, origin, client) => {
          const room = document.querySelector('[data-testid="workspace"]')?.clientHeight
          setTerminalHeight(resizeByPointer(start, origin, client, (n) => clampTerminalHeight(n, room || undefined)))
        }}
        onCommit={() => setTerminalHeight(useAppStore.getState().terminalHeight, true)}
        onReset={resetTerminalHeight}
      />
      <div className="flex h-7 shrink-0 items-center gap-2 border-b border-border bg-panel px-2 text-[11px]">
        <span className="text-fg">Terminal</span>
        <span className="min-w-0 flex-1 truncate text-muted" title={meta?.cwd ?? ''}>
          {bootError ? 'Failed to start' : meta ? `${shellName(meta.shell)} · ${meta.cwd}` : 'Starting…'}
        </span>
        {exited && (
          <button
            type="button"
            className="rounded px-1.5 py-0.5 text-muted hover:bg-hover hover:text-fg"
            onClick={() => {
              setExited(null)
              setBootError(null)
              setMeta(null)
              setEpoch((n) => n + 1)
            }}
          >
            Restart
          </button>
        )}
        <button
          type="button"
          data-testid="terminal-close"
          className="rounded px-1.5 py-0.5 text-muted hover:bg-hover hover:text-fg"
          onClick={toggleTerminal}
          title="Close terminal (Ctrl+`)"
        >
          Close
        </button>
      </div>
      <div ref={hostRef} data-testid="terminal-host" className="terminal-host min-h-0 flex-1" />
    </section>
  )
}

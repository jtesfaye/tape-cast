/** The live xterm buffer, so the smoke test can read what was actually written (the canvas has no text nodes). */
export interface TerminalTextSource {
  text(): string
}

let source: TerminalTextSource | null = null

export function setTerminalTextSource(next: TerminalTextSource | null): void {
  source = next
}

export function terminalText(): string {
  return source ? source.text() : ''
}

import { create } from 'zustand'

interface JumpState {
  path: string | null
  line: number | null
  token: number
  jump: (path: string, line: number | null) => void
}

/** Ask the read-only source viewer to scroll to a line. Both the indicator and strategy viewers listen. */
export const useViewerJump = create<JumpState>((set) => ({
  path: null,
  line: null,
  token: 0,
  jump: (path, line) => set((s) => ({ path, line, token: s.token + 1 }))
}))

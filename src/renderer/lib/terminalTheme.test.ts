import { describe, expect, it } from 'vitest'
import { xtermTheme } from './terminalTheme'

describe('xtermTheme', () => {
  it('follows the app background for dark and light', () => {
    expect(xtermTheme('dark').background).toBe('#0d1017')
    expect(xtermTheme('light').background).toBe('#fafbfc')
    expect(xtermTheme('dark').foreground).not.toBe(xtermTheme('light').foreground)
    expect(xtermTheme('dark').red).not.toBe(xtermTheme('light').red)
  })
})

import { workspace } from '../services'

/**
 * Copy text to the clipboard. `navigator.clipboard` is tried first; it rejects when the window is not focused
 * (and `execCommand('copy')` needs focus too), so the host's clipboard (WorkspaceService) is the reliable
 * fallback. Resolves true on success.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // not focused / not permitted: use the host clipboard
  }
  try {
    await workspace.copyToClipboard(text)
    return true
  } catch {
    return false
  }
}

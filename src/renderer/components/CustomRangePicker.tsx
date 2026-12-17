import { useEffect, useState } from 'react'
import {
  CUSTOM_RANGE_HINT,
  datasetTradeDates,
  suggestCustomRange
} from '@shared/customRange'
import { useAppStore } from '../store/useAppStore'

const btn =
  'shrink-0 rounded px-1.5 py-1 text-xs whitespace-nowrap border border-transparent transition-colors'
const idle = 'text-muted hover:text-fg hover:bg-hover'

/** Custom start/end next to the range presets. Dates are CME sessions in America/Chicago. */
export function CustomRangePicker() {
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)
  const rangePreset = useAppStore((s) => s.rangePreset)
  const customRange = useAppStore((s) => s.customRange)
  const datasetInfo = useAppStore((s) => s.datasetInfo)
  const rangeError = useAppStore((s) => s.rangeError)
  const rangeNotice = useAppStore((s) => s.rangeNotice)
  const loading = useAppStore((s) => s.loading)
  const theme = useAppStore((s) => s.theme)
  const setCustomRange = useAppStore((s) => s.setCustomRange)

  const bounds = datasetTradeDates(datasetInfo)
  const active = rangePreset === 'custom' && customRange !== null
  const title = active
    ? `${CUSTOM_RANGE_HINT} Selected: ${customRange.start} → ${customRange.end}.`
    : CUSTOM_RANGE_HINT

  useEffect(() => {
    if (!open) return
    const state = useAppStore.getState()
    const draft = state.customRange ?? suggestCustomRange(state.meta, state.datasetInfo)
    setStart(draft?.start ?? '')
    setEnd(draft?.end ?? '')
    setLocalError(null)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const scheme = theme === 'dark' ? '[color-scheme:dark]' : '[color-scheme:light]'
  const field = `mt-0.5 w-full rounded border border-border bg-bg px-1.5 py-1 text-xs text-fg outline-none focus:border-accent ${scheme}`
  const message = localError || rangeError

  return (
    <div className="relative">
      <button
        type="button"
        title={rangeError && !open ? `${title}\n${rangeError}` : title}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid="custom-range"
        onClick={() => setOpen((o) => !o)}
        className={`${btn} ${active ? 'border-accent text-fg' : open ? 'border-border text-fg' : idle}`}
      >
        Custom
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <form
            role="dialog"
            aria-label="Custom range"
            data-testid="custom-range-popover"
            className="absolute left-0 top-full z-30 mt-1 w-72 rounded border border-border bg-panel p-2.5 shadow-lg"
            onSubmit={(e) => {
              e.preventDefault()
              void (async () => {
                const err = await setCustomRange({ start, end })
                setLocalError(err)
                if (!err && !useAppStore.getState().rangeNotice) setOpen(false)
              })()
            }}
          >
            <div className="text-xs text-fg">Custom range</div>
            <p className="mt-0.5 text-[10px] leading-snug text-muted" title={CUSTOM_RANGE_HINT}>
              America/Chicago. Each date is the CME session from 5:00 p.m. CT the previous evening through 4:00 p.m. CT.
            </p>
            <label className="mt-2 block text-[10px] text-muted">
              Start
              <input
                type="date"
                className={field}
                value={start}
                min={bounds?.min}
                max={bounds?.max}
                onChange={(e) => {
                  setStart(e.target.value)
                  setLocalError(null)
                }}
                data-testid="custom-range-start"
              />
            </label>
            <label className="mt-1.5 block text-[10px] text-muted">
              End
              <input
                type="date"
                className={field}
                value={end}
                min={bounds?.min}
                max={bounds?.max}
                onChange={(e) => {
                  setEnd(e.target.value)
                  setLocalError(null)
                }}
                data-testid="custom-range-end"
              />
            </label>
            {bounds && (
              <p className="mt-1.5 text-[10px] text-muted" data-testid="custom-range-bounds">
                Available {bounds.min} → {bounds.max}
              </p>
            )}
            {message && (
              <p className="mt-1.5 text-[10px] leading-snug text-red-400" data-testid="custom-range-error" role="alert">
                {message}
              </p>
            )}
            {rangeNotice && rangePreset === 'custom' && (
              <p className="mt-1.5 text-[10px] leading-snug text-amber-500" data-testid="custom-range-notice">
                {rangeNotice}
              </p>
            )}
            <button
              type="submit"
              disabled={loading}
              data-testid="custom-range-apply"
              className={`mt-2 w-full rounded border border-border px-2 py-1 text-xs ${loading ? 'cursor-not-allowed text-muted' : 'text-fg hover:bg-hover'}`}
            >
              {loading ? 'Loading…' : 'Apply'}
            </button>
          </form>
        </>
      )}
    </div>
  )
}

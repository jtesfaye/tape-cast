import { clampDrawerWidth, DRAWER_MAX_WIDTH, DRAWER_MIN_WIDTH, resizeByPointer } from '@shared/layout'
import { useContainerSize } from '../lib/containerSize'
import { useAppStore } from '../store/useAppStore'
import { ScriptPanel } from './ScriptPanel'
import { SplitHandle } from './SplitHandle'

/**
 * Collapsible Chart-tab sidebar: pick the active indicator, edit PARAMS, and read the live source.
 * Width and open/closed are the persisted `drawerWidth` / `drawerOpen` settings.
 */
export function IndicatorSidebar() {
  const open = useAppStore((s) => s.drawerOpen)
  const width = useAppStore((s) => s.drawerWidth)
  const setOpen = useAppStore((s) => s.setDrawerOpen)
  const setWidth = useAppStore((s) => s.setDrawerWidth)
  const resetWidth = useAppStore((s) => s.resetDrawerWidth)
  const rowWidth = useContainerSize('workspace-row', 'width')
  const clamped = clampDrawerWidth(width, rowWidth || undefined)

  if (!open) {
    return (
      <button
        type="button"
        data-testid="indicator-sidebar-open"
        className="flex w-8 shrink-0 flex-col items-center gap-2 border-l border-border bg-panel py-2 text-[10px] text-muted hover:bg-hover hover:text-fg"
        title="Show indicator parameters"
        aria-label="Show indicator parameters"
        aria-expanded={false}
        onClick={() => setOpen(true)}
      >
        <span className="text-sm leading-none">‹</span>
        <span className="[writing-mode:vertical-rl] rotate-180 tracking-wide">Indicators</span>
      </button>
    )
  }

  return (
    <>
      <SplitHandle
        orientation="vertical"
        label="Resize indicator sidebar"
        testId="drawer-resize-handle"
        title="Drag to resize the indicator sidebar. Double-click to reset."
        value={clamped}
        min={DRAWER_MIN_WIDTH}
        max={DRAWER_MAX_WIDTH}
        onDrag={(start, origin, client) => setWidth(clampDrawerWidth(resizeByPointer(start, origin, client, (n) => n), rowWidth || undefined))}
        onCommit={() => setWidth(useAppStore.getState().drawerWidth, true)}
        onReset={resetWidth}
      />
      <aside
        data-testid="indicator-sidebar"
        className="flex min-h-0 shrink-0 flex-col border-l border-border bg-panel"
        style={{ width: clamped }}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5">
          <span className="min-w-0 flex-1 truncate text-xs font-medium">Indicator</span>
          <button
            type="button"
            data-testid="indicator-sidebar-close"
            className="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted hover:bg-hover hover:text-fg"
            title="Hide indicator parameters"
            aria-label="Hide indicator parameters"
            aria-expanded={true}
            onClick={() => setOpen(false)}
          >
            Hide
          </button>
        </div>
        <ScriptPanel />
      </aside>
    </>
  )
}

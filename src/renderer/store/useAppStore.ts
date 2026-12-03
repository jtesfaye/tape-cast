import { create } from 'zustand'
import { DEFAULT_SETTINGS, type Timeframe } from '@shared/types'

export type DrawerTab = 'script' | 'results'

interface AppState {
  drawerOpen: boolean
  drawerTab: DrawerTab
  timeframe: Timeframe
  toggleDrawer: () => void
  setDrawerTab: (t: DrawerTab) => void
  setTimeframe: (t: Timeframe) => void
}

export const useAppStore = create<AppState>((set) => ({
  drawerOpen: DEFAULT_SETTINGS.drawerOpen,
  drawerTab: 'script',
  timeframe: DEFAULT_SETTINGS.timeframe,
  toggleDrawer: () => set((s) => ({ drawerOpen: !s.drawerOpen })),
  setDrawerTab: (drawerTab) => set({ drawerTab }),
  setTimeframe: (timeframe) => set({ timeframe })
}))

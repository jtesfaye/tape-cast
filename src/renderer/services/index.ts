import type { WorkspaceService } from './WorkspaceService'
import { ElectronWorkspaceService } from './ElectronWorkspaceService'

export type { WorkspaceService }

/** Swap this factory to target a web backend later. */
export const workspace: WorkspaceService = new ElectronWorkspaceService()

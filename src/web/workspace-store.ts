import { createStore } from 'zustand/vanilla'
import type { Notification, WorkspaceData } from './models.js'

interface WorkspaceState {
  data: WorkspaceData
  notices: Notification[]
  publish: (data: WorkspaceData) => void
  replaceNotices: (notices: Notification[]) => void
}

// Each mounted workspace owns its store. Never share snapshots across logins.
export function createWorkspaceStore() {
  return createStore<WorkspaceState>()(set => ({
    data: {projects: [], tasks: []},
    notices: [],
    publish: data => set({data}),
    replaceNotices: notices => set({notices}),
  }))
}

export type WorkspaceStore = ReturnType<typeof createWorkspaceStore>

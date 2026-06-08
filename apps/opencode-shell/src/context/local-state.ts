export type ModelKey = { providerID: string; modelID: string; variant?: string }
export type LocalModelSource = "user"

export type LocalState = {
  agent?: string
  model?: ModelKey
  modelSource?: LocalModelSource
  variant?: string | null
}

export type LocalSavedState = {
  session: Record<string, LocalState | undefined>
  workspace?: LocalState
}

const WORKSPACE_KEY = "__workspace__"

export const cloneLocalState = (value: LocalState | undefined) => {
  if (!value) return
  return {
    ...value,
    model: value.model ? { ...value.model } : undefined,
    modelSource: value.modelSource,
  } satisfies LocalState
}

export const explicitLocalModel = (value: LocalState | undefined) => {
  if (value?.modelSource !== "user") return
  return value.model
}

export const workspaceModelSelectionScope = (input: {
  draft?: LocalState
  workspace?: LocalState
  activeVelaShell: boolean
}): LocalState | undefined => {
  if (input.draft) return input.draft
  if (input.activeVelaShell) return undefined
  return input.workspace
}

export const migrateModelSelectionState = (value: unknown): LocalSavedState => {
  if (!value || typeof value !== "object") return { session: {} }

  const item = value as {
    session?: Record<string, LocalState | undefined>
    workspace?: LocalState
    pick?: Record<string, LocalState | undefined>
  }

  if (item.session && typeof item.session === "object") {
    return {
      session: item.session,
      workspace: cloneLocalState(item.workspace),
    }
  }
  if (!item.pick || typeof item.pick !== "object") return { session: {} }

  return {
    session: Object.fromEntries(Object.entries(item.pick).filter(([key]) => key !== WORKSPACE_KEY)),
    workspace: cloneLocalState(item.pick[WORKSPACE_KEY]),
  }
}

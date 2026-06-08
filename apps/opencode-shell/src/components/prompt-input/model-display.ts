export type PromptModelListItem = {
  id: string
  name?: string
  provider: { id: string }
}

export type PromptSessionModel = {
  id: string
  providerID: string
}

export type PromptSelectedModel = {
  modelID: string
  providerID: string
}

export function resolvePromptModelDisplay(input: {
  sessionModel?: PromptSessionModel
  selectedModel?: PromptSelectedModel
  currentModel?: PromptModelListItem
  models: PromptModelListItem[]
  fallbackLabel: string
}) {
  if (input.selectedModel && input.currentModel) {
    return {
      bound: false,
      name: input.currentModel.name ?? input.selectedModel.modelID,
      providerID: input.selectedModel.providerID,
      badge: undefined,
    }
  }

  const sessionModel = input.sessionModel
  if (sessionModel) {
    const bound = input.models.find((item) => item.id === sessionModel.id && item.provider.id === sessionModel.providerID)
    return {
      bound: true,
      name: bound?.name ?? sessionModel.id,
      providerID: sessionModel.providerID,
      badge: "session",
    }
  }

  return {
    bound: false,
    name: input.currentModel?.name ?? input.fallbackLabel,
    providerID: input.currentModel?.provider.id,
    badge: undefined,
  }
}

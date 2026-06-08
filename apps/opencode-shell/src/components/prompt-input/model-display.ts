export type PromptModelListItem = {
  id: string
  name?: string
  provider: { id: string }
}

export type PromptSessionModel = {
  id: string
  providerID: string
}

export function resolvePromptModelDisplay(input: {
  sessionModel?: PromptSessionModel
  currentModel?: PromptModelListItem
  models: PromptModelListItem[]
  fallbackLabel: string
}) {
  const sessionModel = input.sessionModel
  if (sessionModel) {
    const bound = input.models.find((item) => item.id === sessionModel.id && item.provider.id === sessionModel.providerID)
    return {
      bound: true,
      name: bound?.name ?? sessionModel.id,
      providerID: sessionModel.providerID,
    }
  }

  return {
    bound: false,
    name: input.currentModel?.name ?? input.fallbackLabel,
    providerID: input.currentModel?.provider.id,
  }
}

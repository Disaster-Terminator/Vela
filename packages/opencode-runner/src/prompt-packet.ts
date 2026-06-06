export type PromptAsyncInput = {
  model?: OpenCodePromptModelRef;
  agent?: string;
  noReply?: boolean;
  system?: string;
  parts: Array<Record<string, unknown>>;
};

export type OpenCodePromptModelRef = {
  providerID: string;
  modelID: string;
};

export type OpenCodeSessionModelRef = {
  providerID: string;
  id: string;
  variant?: string;
};

export function parseOpenCodeModelRef(value: string | undefined): OpenCodePromptModelRef | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  const slash = trimmed.indexOf("/");
  if (slash <= 0 || slash >= trimmed.length - 1) {
    throw new Error(`Invalid OpenCode model reference: ${trimmed}`);
  }
  return {
    providerID: trimmed.slice(0, slash),
    modelID: trimmed.slice(slash + 1)
  };
}

export function toOpenCodeSessionModelRef(model: OpenCodePromptModelRef | undefined): OpenCodeSessionModelRef | undefined {
  return model ? { providerID: model.providerID, id: model.modelID } : undefined;
}

export type PromptDelivery = "deferred" | "immediate";

export type VelaArtifactWorkspace = {
  root: string;
  files: {
    plan: string;
    pr: string;
  };
};

export function buildVelaArtifactWorkspace(taskId: string): VelaArtifactWorkspace {
  const safeTaskId = taskId
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  const root = `.vela/tasks/${safeTaskId || "task"}`;
  return {
    root,
    files: {
      plan: `${root}/plan.md`,
      pr: `${root}/pr.md`
    }
  };
}

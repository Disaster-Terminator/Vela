export type VelaArtifactGateStatus = "pending" | "ready" | "stale"

export type VelaArtifactGate = {
  kind: string
  label: string
  required: boolean
  ready: boolean
  status: VelaArtifactGateStatus
  source?: "artifact_record" | "artifact_workspace"
  artifactId?: string
  version?: number
}

export type VelaArtifactGates = {
  schemaVersion: "vela.artifact_gates.v1"
  taskId: string
  sessionContinuity: "same_primary_session"
  artifactWorkspace?: {
    root: string
    files: Record<string, string>
  }
  gates: VelaArtifactGate[]
}

export type VelaArtifactWorkspaceEntry = {
  key: string
  label: string
  path: string
}

export type VelaArtifactWorkspaceFile = VelaArtifactWorkspaceEntry & {
  content: string
}

export type VelaArtifactWorkspace = {
  schemaVersion: "vela.artifact_workspace.v1"
  taskId: string
  sessionContinuity: "same_primary_session"
  root: string
  files: VelaArtifactWorkspaceFile[]
}

export type VelaPlanDecision = {
  canExecutePlan: boolean
  canRefinePlan: boolean
  stage: string
  blockedReason?: string
}

export type VelaExecutePlanResult = {
  accepted: true
  permissionId?: string
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export async function fetchVelaArtifactGates(
  velaApiUrl: string,
  taskId: string,
  fetchImpl: FetchLike = fetch,
): Promise<VelaArtifactGates | undefined> {
  const base = velaApiUrl.replace(/\/+$/, "")
  try {
    await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/artifact-gates/sync`, { method: "POST" })
    const response = await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/artifact-gates`, { method: "GET" })
    if (!response.ok) return undefined
    return (await response.json()) as VelaArtifactGates
  } catch {
    return undefined
  }
}

export async function fetchVelaArtifactWorkspace(
  velaApiUrl: string,
  taskId: string,
  fetchImpl: FetchLike = fetch,
): Promise<VelaArtifactWorkspace | undefined> {
  const base = velaApiUrl.replace(/\/+$/, "")
  try {
    await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/artifact-gates/sync`, { method: "POST" })
    const response = await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/artifact-workspace`, {
      method: "GET",
    })
    if (!response.ok) return undefined
    return (await response.json()) as VelaArtifactWorkspace
  } catch {
    return undefined
  }
}

export async function fetchVelaPlanDecision(
  velaApiUrl: string,
  taskId: string,
  fetchImpl: FetchLike = fetch,
): Promise<VelaPlanDecision | undefined> {
  const base = velaApiUrl.replace(/\/+$/, "")
  try {
    await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/artifact-gates/sync`, { method: "POST" })
    const response = await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/snapshot`, { method: "GET" })
    if (!response.ok) return undefined
    const snapshot = (await response.json()) as {
      task?: { stage?: unknown }
      plan?: unknown
      blockingInteraction?: { kind?: unknown } | null
      events?: unknown
    }
    const stage = typeof snapshot.task?.stage === "string" ? snapshot.task.stage : "unknown"
    const hasPlan = hasExecutablePlan(snapshot.plan)
    const blockedByQuestion = snapshot.blockingInteraction?.kind === "question"
    const blockedReason = latestWorkspacePlanQualityMessage(snapshot.events)
    return {
      canExecutePlan: stage === "waiting_user" && hasPlan && !blockedByQuestion,
      canRefinePlan: stage === "waiting_user" || Boolean(blockedReason),
      stage,
      ...(blockedReason ? { blockedReason } : {}),
    }
  } catch {
    return undefined
  }
}

function hasExecutablePlan(plan: unknown): boolean {
  if (!plan || typeof plan !== "object") return false
  const steps = (plan as { steps?: unknown }).steps
  return Array.isArray(steps) && steps.length > 0
}

function latestWorkspacePlanQualityMessage(events: unknown): string | undefined {
  if (!Array.isArray(events)) return undefined
  for (const event of [...events].reverse()) {
    if (!event || typeof event !== "object") continue
    const payload = (event as { payload?: unknown }).payload
    if (!payload || typeof payload !== "object") continue
    const code = (payload as { code?: unknown }).code
    if (code !== "workspace_plan_quality_failed" && code !== "plan_quality_failed") continue
    const message = (payload as { message?: unknown }).message
    return typeof message === "string" && message.trim() ? message : "计划未通过质量门，请补充测试和验证证据。"
  }
  return undefined
}

export async function executeVelaPlan(
  velaApiUrl: string,
  taskId: string,
  fetchImpl: FetchLike = fetch,
): Promise<VelaExecutePlanResult | undefined> {
  const base = velaApiUrl.replace(/\/+$/, "")
  try {
    const response = await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/execute-plan`, { method: "POST" })
    if (!response.ok) return undefined
    return (await response.json()) as VelaExecutePlanResult
  } catch {
    return undefined
  }
}

export function artifactGateSummary(gates: Pick<VelaArtifactGates, "gates">) {
  const required = gates.gates.filter((gate) => gate.required)
  return {
    ready: required.filter((gate) => gate.ready).length,
    total: required.length,
    pendingRequired: required.filter((gate) => !gate.ready).map((gate) => gate.label),
  }
}

const artifactWorkspaceLabels: Record<string, string> = {
  plan: "计划",
}

export function artifactWorkspaceEntries(gates: Pick<VelaArtifactGates, "artifactWorkspace">): VelaArtifactWorkspaceEntry[] {
  const files = gates.artifactWorkspace?.files
  if (!files) return []
  return Object.entries(files)
    .filter(([, path]) => Boolean(path))
    .map(([key, path]) => ({
      key,
      label: artifactWorkspaceLabels[key] ?? key,
      path,
    }))
}

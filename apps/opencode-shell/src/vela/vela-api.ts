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

export type VelaExecutePlanResult = {
  accepted: true
  permissionId?: string
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

const VELA_INTERNAL_AGENTS = new Set(["plan", "build", "vela-plan", "vela-build"])
const VELA_RESERVED_SLASH_COMMANDS = new Set(["build-plan"])

export function isVelaInternalAgent(agentName: string | undefined) {
  return !!agentName && VELA_INTERNAL_AGENTS.has(agentName)
}

export function isVelaReservedSlashCommand(commandName: string | undefined) {
  if (!commandName) return false
  const normalized = commandName.startsWith("/") ? commandName.slice(1) : commandName
  return VELA_RESERVED_SLASH_COMMANDS.has(normalized)
}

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

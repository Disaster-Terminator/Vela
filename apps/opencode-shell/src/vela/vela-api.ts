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

export type VelaTaskSnapshot = {
  task: {
    stage: string
  }
  controls?: {
    canCreatePr?: boolean
  }
  pr?: {
    status?: string
    url?: string | null
    title?: string
  } | null
}

export type VelaPrAction =
  | { kind: "none" }
  | { kind: "create"; label: "创建 PR" }
  | { kind: "view"; label: "查看 PR"; url: string }

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export const VELA_PILOT_AGENT = "vela-pilot"

const VELA_INTERNAL_AGENTS = new Set(["plan", "build"])

export function isVelaInternalAgent(agentName: string | undefined) {
  return !!agentName && VELA_INTERNAL_AGENTS.has(agentName)
}

export function preferredVelaAgent<T extends { name: string }>(agents: readonly T[]): T | undefined {
  return agents.find((agent) => agent.name === VELA_PILOT_AGENT) ?? agents[0]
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

export async function fetchVelaTaskSnapshot(
  velaApiUrl: string,
  taskId: string,
  fetchImpl: FetchLike = fetch,
): Promise<VelaTaskSnapshot | undefined> {
  const base = velaApiUrl.replace(/\/+$/, "")
  try {
    await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/artifact-gates/sync`, { method: "POST" })
    const response = await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/snapshot`, { method: "GET" })
    if (!response.ok) return undefined
    return (await response.json()) as VelaTaskSnapshot
  } catch {
    return undefined
  }
}

export async function createVelaPullRequest(
  velaApiUrl: string,
  taskId: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ pr?: { url?: string | null; status?: string } } | undefined> {
  const base = velaApiUrl.replace(/\/+$/, "")
  const response = await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/pr`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  })
  if (!response.ok) return undefined
  return (await response.json()) as { pr?: { url?: string | null; status?: string } }
}

export async function postVelaRuntimeEvent(
  velaApiUrl: string,
  taskId: string,
  event: unknown,
  fetchImpl: FetchLike = fetch,
): Promise<boolean> {
  const base = velaApiUrl.replace(/\/+$/, "")
  try {
    const response = await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/runtime-events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event),
    })
    return response.ok
  } catch {
    return false
  }
}

export function velaPrActionState(snapshot: VelaTaskSnapshot | undefined): VelaPrAction {
  const url = snapshot?.pr?.url
  if (url) return { kind: "view", label: "查看 PR", url }
  if (snapshot?.controls?.canCreatePr) return { kind: "create", label: "创建 PR" }
  return { kind: "none" }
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
  pr: "PR 草稿",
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

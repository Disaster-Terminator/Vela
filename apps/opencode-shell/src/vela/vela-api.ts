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
  editable?: boolean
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
    [key: string]: unknown
  }
  controls?: {
    canCreatePr?: boolean
    canRepairTask?: boolean
    canRepairPr?: boolean
  }
  repair?: {
    reason?: string
    message?: string
  } | null
  prReadyGate?: VelaPrReadyGate
  pr?: {
    status?: string
    url?: string | null
    title?: string
  } | null
}

export type VelaSkillScope = "builtin" | "custom"

export type VelaSkillEntry = {
  scope: VelaSkillScope
  slug: string
  title: string
  path: string
  editable: boolean
  content: string
  taskId?: string
}

export type VelaSkillLibrary = {
  schemaVersion: "vela.skill_library.v1"
  taskId?: string
  roots: {
    custom: string
  }
  builtIn: VelaSkillEntry[]
  custom: VelaSkillEntry[]
}

export type VelaPrReadyGateReason =
  | "missing_pr_handoff"
  | "missing_commit"
  | "verification_missing"
  | "verification_failed"
  | "commit_mismatch"
  | "pending_question"
  | "pending_permission"
  | "api_binding_error"
  | "test_evidence_missing"

export type VelaPrReadyGate = {
  ready: boolean
  reasons: VelaPrReadyGateReason[]
  testFiles?: string[]
  noTestWaiver?: boolean
  commitSha?: string
  handoffCommitSha?: string
}

export type VelaTaskAction =
  | { kind: "none"; label?: string }
  | { kind: "create"; label: "创建 PR" }
  | { kind: "repair"; target: "task" | "pr"; label: "修复任务" | "修复 PR"; notice?: string }
  | { kind: "view"; label: "查看 PR"; url: string }

export type VelaSnapshotStatus = "idle" | "loading" | "ready" | "error"

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export const VELA_PILOT_AGENT = "vela-pilot"

const VELA_INTERNAL_AGENTS = new Set(["plan", "build", "vela-plan"])

export function isVelaInternalAgent(agentName: string | undefined) {
  return !!agentName && VELA_INTERNAL_AGENTS.has(agentName)
}

export function preferredVelaAgent<T extends { name: string }>(agents: readonly T[]): T | undefined {
  return agents.find((agent) => agent.name === VELA_PILOT_AGENT) ?? agents.find((agent) => !isVelaInternalAgent(agent.name))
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

export async function saveVelaArtifactWorkspaceFile(
  velaApiUrl: string,
  taskId: string,
  key: string,
  content: string,
  fetchImpl: FetchLike = fetch,
) {
  const base = velaApiUrl.replace(/\/+$/, "")
  const response = await fetchImpl(
    `${base}/api/tasks/${encodeURIComponent(taskId)}/artifact-workspace/${encodeURIComponent(key)}`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    },
  )
  if (!response.ok) throw new Error(`Failed to save Vela artifact ${key}`)
  return response.json()
}

export async function fetchVelaSkillLibrary(
  velaApiUrl: string,
  taskId?: string,
  fetchImpl: FetchLike = fetch,
): Promise<VelaSkillLibrary | undefined> {
  const base = velaApiUrl.replace(/\/+$/, "")
  const suffix = taskId ? `?taskId=${encodeURIComponent(taskId)}` : ""
  try {
    const response = await fetchImpl(`${base}/api/skills${suffix}`, { method: "GET" })
    if (!response.ok) return undefined
    return (await response.json()) as VelaSkillLibrary
  } catch {
    return undefined
  }
}

export async function saveVelaCustomSkill(
  velaApiUrl: string,
  slug: string,
  content: string,
  fetchImpl: FetchLike = fetch,
) {
  const base = velaApiUrl.replace(/\/+$/, "")
  const response = await fetchImpl(`${base}/api/skills/custom/${encodeURIComponent(slug)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content }),
  })
  if (!response.ok) throw new Error(`Failed to save Vela custom skill ${slug}`)
  return response.json()
}

export async function deleteVelaCustomSkill(
  velaApiUrl: string,
  slug: string,
  fetchImpl: FetchLike = fetch,
) {
  const base = velaApiUrl.replace(/\/+$/, "")
  const response = await fetchImpl(`${base}/api/skills/custom/${encodeURIComponent(slug)}`, {
    method: "DELETE",
  })
  if (!response.ok) throw new Error(`Failed to delete Vela custom skill ${slug}`)
  return response.json()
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
): Promise<{ pr?: { url?: string | null; status?: string }; task?: VelaTaskSnapshot["task"] } | undefined> {
  const base = velaApiUrl.replace(/\/+$/, "")
  const response = await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/pr`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  })
  if (!response.ok) return undefined
  return (await response.json()) as { pr?: { url?: string | null; status?: string }; task?: VelaTaskSnapshot["task"] }
}

export async function repairVelaPullRequest(
  velaApiUrl: string,
  taskId: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ accepted?: boolean; forwardedToExecution?: boolean; task?: VelaTaskSnapshot["task"] } | undefined> {
  const base = velaApiUrl.replace(/\/+$/, "")
  const response = await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/pr/repair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  })
  if (!response.ok) return undefined
  return (await response.json()) as { accepted?: boolean; forwardedToExecution?: boolean; task?: VelaTaskSnapshot["task"] }
}

export async function repairVelaTask(
  velaApiUrl: string,
  taskId: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ accepted?: boolean; forwardedToExecution?: boolean; task?: VelaTaskSnapshot["task"] } | undefined> {
  const base = velaApiUrl.replace(/\/+$/, "")
  const response = await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/repair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  })
  if (!response.ok) return undefined
  return (await response.json()) as { accepted?: boolean; forwardedToExecution?: boolean; task?: VelaTaskSnapshot["task"] }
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

export function velaTaskActionState(snapshot: VelaTaskSnapshot | undefined): VelaTaskAction {
  const url = snapshot?.pr?.url
  if (url) return { kind: "view", label: "查看 PR", url }
  if (snapshot?.controls?.canCreatePr) return { kind: "create", label: "创建 PR" }
  const notice = snapshot?.prReadyGate && !snapshot.prReadyGate.ready ? velaPrReadyGateNotice(snapshot.prReadyGate) : undefined
  if (snapshot?.task.stage === "needs_repair" && snapshot.controls?.canRepairPr) return { kind: "repair", target: "pr", label: "修复 PR", notice }
  if (snapshot?.task.stage === "needs_repair" && snapshot.controls?.canRepairTask) {
    return { kind: "repair", target: "task", label: "修复任务", notice: snapshot.repair?.message ?? notice }
  }
  return notice ? { kind: "none", label: notice } : { kind: "none" }
}

export function velaTaskBindingNotice(input: {
  active?: boolean
  taskId?: string
  apiUrl?: string
  snapshotStatus?: VelaSnapshotStatus
}) {
  if (!input.active) return undefined
  if (!input.taskId?.trim()) return "Vela 绑定异常：缺少 task id"
  if (!input.apiUrl?.trim()) return "Vela 绑定异常：缺少 API URL"
  if (input.snapshotStatus === "error") return "Vela 绑定异常：无法读取任务状态"
  return undefined
}

const prReadyGateReasonLabels: Record<VelaPrReadyGateReason, string> = {
  missing_pr_handoff: "缺少 .vela/pr.md",
  missing_commit: "缺少本地提交",
  verification_missing: "缺少验证通过证据",
  verification_failed: "验证失败",
  commit_mismatch: "PR handoff 与当前提交不一致",
  pending_question: "仍有待回答问题",
  pending_permission: "仍有待处理权限",
  api_binding_error: "任务运行时绑定异常",
  test_evidence_missing: "缺少跟踪的测试文件或测试豁免",
}

export function velaPrReadyGateNotice(gate: VelaPrReadyGate): string {
  if (gate.ready) return "PR 已就绪"
  return `PR 未就绪：${gate.reasons.map((reason) => prReadyGateReasonLabels[reason] ?? reason).join("、")}`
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
    .filter(([key]) => key === "plan" || key === "pr")
    .filter(([, path]) => Boolean(path))
    .map(([key, path]) => ({
      key,
      label: artifactWorkspaceLabels[key] ?? key,
      path,
    }))
}

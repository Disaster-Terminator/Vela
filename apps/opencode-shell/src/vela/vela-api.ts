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
  canRevisePlan: boolean
  stage: string
  blockedReason?: string
}

export type VelaExecutePlanResult = {
  accepted: true
  permissionId?: string
}

export type VelaRevisePlanResult = {
  accepted: true
  forwardedToPlanning: boolean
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
      canRevisePlan: Boolean(blockedReason),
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
    return planQualityMessageForDisplay(typeof message === "string" ? message : undefined)
  }
  return undefined
}

function planQualityMessageForDisplay(rawMessage: string | undefined): string {
  const message = rawMessage?.trim()
  if (!message) return "计划未通过质量门，请补充测试和验证证据。"
  const localized = Object.entries(planQualityIssueMessages)
    .filter(([code]) => message.includes(code))
    .map(([, text]) => text)
  if (localized.length > 0) return [...new Set(localized)].join("；")
  return /[\u4e00-\u9fff]/.test(message) ? message : "计划未通过质量门，请补充测试和验证证据。"
}

const planQualityIssueMessages: Record<string, string> = {
  missing_plan: "还没有可执行计划，请先让 agent 写出明确的实施计划。",
  missing_target_files: "计划缺少目标文件，请写明预计修改或新增的具体文件。",
  missing_context_evidence: "计划缺少上下文依据，请先让 agent 读取并引用相关代码文件。",
  missing_acceptance_criteria: "需求缺少验收标准，请先补充可验证的完成条件。",
  missing_verify_commands: "计划缺少验证命令，请写明要运行的测试或检查命令。",
  missing_behavior_test_contract: "计划缺少行为级测试约束。只写 build、lint 或语法检查不够，需要包含测试命令或明确说明这是测试基础设施变更。",
  missing_behavior_test_evidence: "计划缺少测试证据。请在计划中写明要新增或修改哪些行为测试，或说明这是测试基础设施变更并列出验证方式。",
  missing_requirement_boundary_evidence: "计划没有覆盖需求边界，请补充前端、后端、数据或验证范围的依据。",
  missing_claim_evidence: "计划中的范围判断缺少证据，请补充对应代码或文件依据。",
  unconfirmed_product_assumption: "计划包含会影响实现的未确认假设，请先向用户澄清。",
  internal_prompt_leak: "计划混入了内部提示词或 agent 执行脚手架，请改写成面向任务的实施计划。",
  non_concrete_target_file: "计划目标不是具体文件，请改成明确的工作区文件路径。",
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

export async function reviseVelaPlan(
  velaApiUrl: string,
  taskId: string,
  fetchImpl: FetchLike = fetch,
): Promise<VelaRevisePlanResult | undefined> {
  const base = velaApiUrl.replace(/\/+$/, "")
  try {
    const response = await fetchImpl(`${base}/api/tasks/${encodeURIComponent(taskId)}/plan/revise`, { method: "POST" })
    if (!response.ok) return undefined
    return (await response.json()) as VelaRevisePlanResult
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

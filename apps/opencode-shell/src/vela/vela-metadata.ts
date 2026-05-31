export type VelaMetadataInput = {
  taskId?: string
  sessionId?: string
  routeDir?: string
  apiUrl?: string
  homeUrl?: string
  serverUrl?: string
  debugChrome?: string
}

export type VelaTraceAnchor = {
  id: string
  taskId: string
  sessionId?: string
}

function text(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed || undefined
}

export function buildVelaTraceAnchor(input: VelaMetadataInput): VelaTraceAnchor | undefined {
  const taskId = text(input.taskId)
  if (!taskId) return
  const sessionId = text(input.sessionId)
  return {
    id: sessionId ? `${taskId}:${sessionId}` : taskId,
    taskId,
    sessionId,
  }
}

export function formatVelaTraceClipboard(anchor: VelaTraceAnchor | undefined): string {
  return anchor ? `vela_trace=${anchor.id}` : ""
}

export function formatVelaTraceLabel(anchor: VelaTraceAnchor | undefined): string {
  if (!anchor) return ""
  const task = shortId(anchor.taskId)
  const session = anchor.sessionId ? shortSessionId(anchor.sessionId) : undefined
  return session ? `task ${task} · ses ${session}` : `task ${task}`
}

function shortId(value: string): string {
  return value.trim().slice(0, 8)
}

function shortSessionId(value: string): string {
  return value.trim().replace(/^ses_/, "").slice(0, 8)
}

export function normalizeLaunchServerUrl(input: string | null | undefined) {
  const trimmed = input?.trim()
  if (!trimmed) return
  const withProtocol = /^https?:\/\//.test(trimmed) ? trimmed : `http://${trimmed}`
  return withProtocol.replace(/\/+$/, "")
}

export function normalizeLaunchHref(input: string | null | undefined) {
  const trimmed = input?.trim()
  if (!trimmed) return
  if (trimmed.startsWith("/")) return trimmed
  if (!/^https?:\/\//.test(trimmed)) return
  try {
    const url = new URL(trimmed)
    return url.toString().replace(/\/+$/, "")
  } catch {
    return
  }
}

function normalizeLaunchText(input: string | null | undefined) {
  const trimmed = input?.trim()
  return trimmed || undefined
}

function launchFlag(input: string | null | undefined) {
  return ["1", "true", "yes", "on"].includes(input?.trim().toLowerCase() ?? "")
}

function optionalLaunchFlag(input: string | null | undefined) {
  if (input == null) return undefined
  return launchFlag(input)
}

const VELA_LAUNCH_STORAGE_KEY = "vela.launch.v1"
const VELA_LAUNCH_PROMPT_STORAGE_PREFIX = "vela.launch-prompt.consumed.v1"

type StoredVelaLaunch = {
  velaApiUrl?: string
  velaTaskId?: string
  velaHomeUrl?: string
  debugChrome?: boolean
}

function storage() {
  try {
    return typeof sessionStorage === "undefined" ? undefined : sessionStorage
  } catch {
    return undefined
  }
}

function readStoredVelaLaunch(): StoredVelaLaunch | undefined {
  const raw = storage()?.getItem(VELA_LAUNCH_STORAGE_KEY)
  if (!raw) return
  try {
    const parsed = JSON.parse(raw) as StoredVelaLaunch
    if (!parsed.velaApiUrl && !parsed.velaTaskId && !parsed.velaHomeUrl) return
    return parsed
  } catch {
    return
  }
}

function inferVelaLaunchFromLocation(): StoredVelaLaunch | undefined {
  if (typeof location === "undefined") return
  const slug = location.pathname.split("/").filter(Boolean)[0]
  if (!slug) return
  const directory = decodeBase64Url(slug)
  const taskId =
    directory?.match(/(?:^|\/)\.vela-worktrees\/([^/]+)(?:\/|$)/)?.[1] ??
    directory?.match(/(?:^|\/)\.vela\/tasks\/([^/]+)\/worktree(?:\/|$)/)?.[1]
  if (!taskId) return
  const host = location.hostname || "127.0.0.1"
  const protocol = location.protocol === "https:" ? "https" : "http"
  return {
    velaTaskId: taskId,
    velaApiUrl: `${protocol}://${host}:8787`,
    velaHomeUrl: `${protocol}://${host}:5173`,
    debugChrome: false,
  }
}

function decodeBase64Url(value: string): string | undefined {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/")
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=")
    if (typeof atob === "function") return decodeURIComponent(escape(atob(padded)))
    if (typeof Buffer !== "undefined") return Buffer.from(padded, "base64").toString("utf8")
    return
  } catch {
    return
  }
}

export function rememberVelaLaunch(input: {
  activeVelaShell?: boolean
  velaApiUrl?: string
  velaTaskId?: string
  velaHomeUrl?: string
  debugChrome?: boolean
}) {
  if (!input.activeVelaShell) return
  storage()?.setItem(
    VELA_LAUNCH_STORAGE_KEY,
    JSON.stringify({
      velaApiUrl: input.velaApiUrl,
      velaTaskId: input.velaTaskId,
      velaHomeUrl: input.velaHomeUrl,
      debugChrome: input.debugChrome === true,
    }),
  )
}

function hashLaunchPrompt(input: string) {
  let hash = 2166136261
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

export function consumeVelaLaunchPromptOnce(input: {
  prompt?: string | null
  sessionKey?: string
  velaTaskId?: string
}) {
  const text = normalizeLaunchText(input.prompt)
  if (!text) return

  const sessionKey = normalizeLaunchText(input.sessionKey) ?? "session"
  const taskKey = normalizeLaunchText(input.velaTaskId) ?? "task"
  const key = `${taskKey}:${sessionKey}:${hashLaunchPrompt(text)}`
  const marker = `${VELA_LAUNCH_PROMPT_STORAGE_PREFIX}:${key}`
  const store = storage()
  if (!store) return { key, text }
  if (store.getItem(marker)) return
  store.setItem(marker, "1")
  return { key, text }
}

export function resolveVelaShell(input: { params: URLSearchParams; showOpenCodeChrome?: boolean }) {
  const stored = readStoredVelaLaunch()
  const inferred = inferVelaLaunchFromLocation()
  const velaApiUrl = normalizeLaunchServerUrl(input.params.get("vela_api_url")) ?? inferred?.velaApiUrl ?? stored?.velaApiUrl
  const velaTaskId =
    normalizeLaunchText(input.params.get("vela_task_id")) ??
    normalizeLaunchText(input.params.get("task")) ??
    inferred?.velaTaskId ??
    stored?.velaTaskId
  const velaHomeUrl = normalizeLaunchHref(input.params.get("vela_home_url")) ?? inferred?.velaHomeUrl ?? stored?.velaHomeUrl
  const active = Boolean(velaTaskId || velaApiUrl || velaHomeUrl)
  const debugChrome = optionalLaunchFlag(input.params.get("vela_debug_chrome")) ?? (inferred ? false : stored?.debugChrome === true)

  return {
    active,
    velaApiUrl,
    velaTaskId,
    velaHomeUrl,
    debugChrome,
    showOpenCodeChrome: !active || debugChrome || input.showOpenCodeChrome === true,
  }
}

export function resolveVelaArtifactContext(input: { params: URLSearchParams }) {
  const shell = resolveVelaShell(input)
  return {
    taskId: shell.velaTaskId,
    apiUrl: shell.velaApiUrl,
  }
}

export function resolveVelaLaunch(input: {
  fallbackServerUrl: string
  params: URLSearchParams
  storedDefaultServerUrl: string | null
}) {
  const launchServerUrl = normalizeLaunchServerUrl(input.params.get("server_url"))
  const velaShell = resolveVelaShell({ params: input.params })
  const serverUrl = launchServerUrl ?? input.fallbackServerUrl
  const defaultServerUrl = launchServerUrl ?? input.storedDefaultServerUrl ?? input.fallbackServerUrl

  return {
    serverUrl,
    defaultServerUrl,
    velaApiUrl: velaShell.velaApiUrl,
    velaTaskId: velaShell.velaTaskId,
    velaHomeUrl: velaShell.velaHomeUrl,
    debugChrome: velaShell.debugChrome,
    activeVelaShell: velaShell.active,
    paramsToClear: velaShell.active ? ["auth_token"] : ["auth_token", "server_url"],
  }
}

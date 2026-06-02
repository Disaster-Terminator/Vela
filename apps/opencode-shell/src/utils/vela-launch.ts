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

export function resolveVelaShell(input: { params: URLSearchParams; showOpenCodeChrome?: boolean }) {
  const velaApiUrl = normalizeLaunchServerUrl(input.params.get("vela_api_url"))
  const velaTaskId = normalizeLaunchText(input.params.get("vela_task_id")) ?? normalizeLaunchText(input.params.get("task"))
  const velaHomeUrl = normalizeLaunchHref(input.params.get("vela_home_url"))
  const active = Boolean(velaTaskId || velaApiUrl || velaHomeUrl)
  const debugChrome = launchFlag(input.params.get("vela_debug_chrome"))

  return {
    active,
    velaApiUrl,
    velaTaskId,
    velaHomeUrl,
    debugChrome,
    showOpenCodeChrome: !active || debugChrome || input.showOpenCodeChrome === true,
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
    activeVelaShell: velaShell.active,
    paramsToClear: velaShell.active ? ["auth_token"] : ["auth_token", "server_url"],
  }
}

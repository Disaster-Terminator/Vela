export function normalizeLaunchServerUrl(input: string | null | undefined) {
  const trimmed = input?.trim()
  if (!trimmed) return
  const withProtocol = /^https?:\/\//.test(trimmed) ? trimmed : `http://${trimmed}`
  return withProtocol.replace(/\/+$/, "")
}

function normalizeLaunchText(input: string | null | undefined) {
  const trimmed = input?.trim()
  return trimmed || undefined
}

export function resolveVelaLaunch(input: {
  fallbackServerUrl: string
  params: URLSearchParams
  storedDefaultServerUrl: string | null
}) {
  const launchServerUrl = normalizeLaunchServerUrl(input.params.get("server_url"))
  const velaApiUrl = normalizeLaunchServerUrl(input.params.get("vela_api_url"))
  const velaTaskId = normalizeLaunchText(input.params.get("vela_task_id")) ?? normalizeLaunchText(input.params.get("task"))
  const serverUrl = launchServerUrl ?? input.fallbackServerUrl
  const defaultServerUrl = launchServerUrl ?? input.storedDefaultServerUrl ?? input.fallbackServerUrl

  return {
    serverUrl,
    defaultServerUrl,
    velaApiUrl,
    velaTaskId,
    paramsToClear: ["auth_token", "server_url"],
  }
}

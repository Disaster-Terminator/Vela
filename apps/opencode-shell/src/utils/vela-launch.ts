export function normalizeLaunchServerUrl(input: string | null | undefined) {
  const trimmed = input?.trim()
  if (!trimmed) return
  const withProtocol = /^https?:\/\//.test(trimmed) ? trimmed : `http://${trimmed}`
  return withProtocol.replace(/\/+$/, "")
}

export function resolveVelaLaunch(input: {
  fallbackServerUrl: string
  params: URLSearchParams
  storedDefaultServerUrl: string | null
}) {
  const launchServerUrl = normalizeLaunchServerUrl(input.params.get("server_url"))
  const serverUrl = launchServerUrl ?? input.fallbackServerUrl
  const defaultServerUrl = launchServerUrl ?? input.storedDefaultServerUrl ?? input.fallbackServerUrl

  return {
    serverUrl,
    defaultServerUrl,
    paramsToClear: ["auth_token", "server_url"],
  }
}

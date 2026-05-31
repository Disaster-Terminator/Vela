export type VelaMetadataInput = {
  taskId?: string
  sessionId?: string
  routeDir?: string
  apiUrl?: string
  homeUrl?: string
  serverUrl?: string
  debugChrome?: string
}

export type VelaMetadataEntry = {
  key: string
  label: string
  value: string
}

function text(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed || undefined
}

function debugChromeLabel(value: string | undefined): string | undefined {
  const normalized = value?.trim().toLowerCase()
  return normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on" ? "chrome" : undefined
}

export function buildVelaMetadataEntries(input: VelaMetadataInput): VelaMetadataEntry[] {
  const values: Array<VelaMetadataEntry | undefined> = [
    text(input.taskId) ? { key: "task", label: "task", value: text(input.taskId)! } : undefined,
    text(input.sessionId) ? { key: "session", label: "session", value: text(input.sessionId)! } : undefined,
    text(input.routeDir) ? { key: "routeDir", label: "route", value: text(input.routeDir)! } : undefined,
    text(input.apiUrl) ? { key: "api", label: "api", value: text(input.apiUrl)! } : undefined,
    text(input.serverUrl) ? { key: "server", label: "server", value: text(input.serverUrl)! } : undefined,
    text(input.homeUrl) ? { key: "home", label: "home", value: text(input.homeUrl)! } : undefined,
    debugChromeLabel(input.debugChrome)
      ? { key: "debugChrome", label: "debug", value: debugChromeLabel(input.debugChrome)! }
      : undefined,
  ]

  return values.filter((entry): entry is VelaMetadataEntry => !!entry)
}

export function formatVelaMetadataClipboard(entries: VelaMetadataEntry[]): string {
  return entries.map((entry) => `${entry.label}=${entry.value}`).join("\n")
}

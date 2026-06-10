function normalizeBasePath(input: string | null | undefined) {
  const trimmed = input?.trim()
  if (!trimmed || trimmed === "/") return
  return `/${trimmed.replace(/^\/+/, "").replace(/\/+$/, "")}`
}

export function opencodeRouterBasePath(input: { explicitBase?: string | null; pathname?: string }) {
  const explicit = normalizeBasePath(input.explicitBase)
  if (explicit) return explicit

  const pathname = input.pathname ?? (typeof location === "undefined" ? "" : location.pathname)
  if (pathname === "/opencode" || pathname.startsWith("/opencode/")) return "/opencode"
  return undefined
}

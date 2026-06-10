import { describe, expect, test } from "vitest"
import { authFromToken, authTokenFromCredentials, fetchWithCredentialsForOpenCode } from "./server"

describe("authFromToken", () => {
  test("decodes basic auth credentials from auth_token", () => {
    expect(authFromToken(btoa("kit:secret"))).toEqual({ username: "kit", password: "secret" })
  })

  test("defaults blank username to opencode", () => {
    expect(authFromToken(btoa(":secret"))).toEqual({ username: "opencode", password: "secret" })
  })

  test("ignores malformed tokens", () => {
    expect(authFromToken("not base64")).toBeUndefined()
    expect(authFromToken(btoa("missing-separator"))).toBeUndefined()
  })
})

describe("authTokenFromCredentials", () => {
  test("encodes credentials with the default username", () => {
    expect(authTokenFromCredentials({ password: "secret" })).toBe(btoa("opencode:secret"))
  })
})

describe("fetchWithCredentialsForOpenCode", () => {
  test("includes browser credentials for Request inputs", async () => {
    let seen: Request | undefined
    const fetcher = (async (input: RequestInfo | URL) => {
      seen = input as Request
      return new Response("{}")
    }) as typeof fetch

    await fetchWithCredentialsForOpenCode(fetcher)(new Request("https://vela.example/opencode-server/permission"))

    expect(seen?.credentials).toBe("include")
  })

  test("includes browser credentials for URL inputs", async () => {
    let seen: RequestInit | undefined
    const fetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen = init
      return new Response("{}")
    }) as typeof fetch

    await fetchWithCredentialsForOpenCode(fetcher)("https://vela.example/opencode-server/permission")

    expect(seen?.credentials).toBe("include")
  })
})

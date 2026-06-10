import { describe, expect, it } from "vitest"
import { opencodeRouterBasePath } from "./router-base"

describe("opencodeRouterBasePath", () => {
  it("uses an explicit base path for cloud /opencode deployments", () => {
    expect(opencodeRouterBasePath({ explicitBase: "/opencode/", pathname: "/opencode/workspace/session" })).toBe("/opencode")
  })

  it("infers the cloud base path from the current URL when no explicit base is configured", () => {
    expect(opencodeRouterBasePath({ pathname: "/opencode/workspace/session" })).toBe("/opencode")
  })

  it("keeps local root-mounted development shells unbased", () => {
    expect(opencodeRouterBasePath({ pathname: "/workspace/session" })).toBeUndefined()
    expect(opencodeRouterBasePath({ explicitBase: "/", pathname: "/workspace/session" })).toBeUndefined()
  })
})

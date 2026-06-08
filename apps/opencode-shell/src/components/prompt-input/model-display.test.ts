import { describe, expect, test } from "bun:test"
import { resolvePromptModelDisplay } from "./model-display"

describe("resolvePromptModelDisplay", () => {
  test("prefers the bound session model over the local default", () => {
    const result = resolvePromptModelDisplay({
      sessionModel: { providerID: "litellm-cloud", id: "doubao-seed-2.0-lite" },
      currentModel: { provider: { id: "opencode" }, id: "big-pickle", name: "Big Pickle" },
      models: [
        { provider: { id: "opencode" }, id: "big-pickle", name: "Big Pickle" },
        { provider: { id: "litellm-cloud" }, id: "doubao-seed-2.0-lite", name: "doubao-seed-2.0-lite" },
      ],
      fallbackLabel: "Select model",
    })

    expect(result).toEqual({
      bound: true,
      name: "doubao-seed-2.0-lite",
      providerID: "litellm-cloud",
    })
  })

  test("falls back to the local model when the session is not bound", () => {
    const result = resolvePromptModelDisplay({
      currentModel: { provider: { id: "opencode" }, id: "big-pickle", name: "Big Pickle" },
      models: [],
      fallbackLabel: "Select model",
    })

    expect(result).toEqual({
      bound: false,
      name: "Big Pickle",
      providerID: "opencode",
    })
  })
})

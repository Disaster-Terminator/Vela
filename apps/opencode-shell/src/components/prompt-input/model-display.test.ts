import { describe, expect, test } from "bun:test"
import { resolvePromptModelDisplay } from "./model-display"

describe("resolvePromptModelDisplay", () => {
  test("prefers the bound session model over the local default", () => {
    const result = resolvePromptModelDisplay({
      sessionModel: { providerID: "litellm-cloud", id: "openai/deepseek-v4-flash" },
      currentModel: { provider: { id: "opencode" }, id: "big-pickle", name: "Big Pickle" },
      models: [
        { provider: { id: "opencode" }, id: "big-pickle", name: "Big Pickle" },
        { provider: { id: "litellm-cloud" }, id: "openai/deepseek-v4-flash", name: "openai/deepseek-v4-flash" },
      ],
      fallbackLabel: "Select model",
    })

    expect(result).toEqual({
      bound: true,
      name: "openai/deepseek-v4-flash",
      providerID: "litellm-cloud",
      badge: "session",
    })
  })

  test("uses the explicit session-local selection over the bound session model", () => {
    const result = resolvePromptModelDisplay({
      sessionModel: { providerID: "litellm-cloud", id: "old-model" },
      selectedModel: { providerID: "litellm-cloud", modelID: "openai/deepseek-v4-flash" },
      currentModel: { provider: { id: "litellm-cloud" }, id: "openai/deepseek-v4-flash", name: "openai/deepseek-v4-flash" },
      models: [
        { provider: { id: "litellm-cloud" }, id: "old-model", name: "old-model" },
        { provider: { id: "litellm-cloud" }, id: "openai/deepseek-v4-flash", name: "openai/deepseek-v4-flash" },
      ],
      fallbackLabel: "Select model",
    })

    expect(result).toEqual({
      bound: false,
      name: "openai/deepseek-v4-flash",
      providerID: "litellm-cloud",
      badge: undefined,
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
      badge: undefined,
    })
  })
})

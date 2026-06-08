import { describe, expect, test } from "bun:test"
import { migrateModelSelectionState } from "./local-state"

describe("migrateModelSelectionState", () => {
  test("preserves the workspace model from the current persisted shape", () => {
    const migrated = migrateModelSelectionState({
      session: {
        "session-1": {
          agent: "vela-pilot",
          model: { providerID: "litellm-cloud", modelID: "old-model" },
        },
      },
      workspace: {
        agent: "vela-pilot",
        model: { providerID: "litellm-cloud", modelID: "openai/deepseek-v4-flash" },
      },
    })

    expect(migrated.workspace).toEqual({
      agent: "vela-pilot",
      model: { providerID: "litellm-cloud", modelID: "openai/deepseek-v4-flash" },
    })
    expect(migrated.session["session-1"]?.model).toEqual({ providerID: "litellm-cloud", modelID: "old-model" })
  })

  test("migrates the legacy workspace pick instead of dropping it", () => {
    const migrated = migrateModelSelectionState({
      pick: {
        __workspace__: {
          agent: "vela-pilot",
          model: { providerID: "litellm-cloud", modelID: "openai/deepseek-v4-flash" },
        },
        "session-1": {
          agent: "vela-pilot",
          model: { providerID: "litellm-cloud", modelID: "old-model" },
        },
      },
    })

    expect(migrated.workspace?.model).toEqual({ providerID: "litellm-cloud", modelID: "openai/deepseek-v4-flash" })
    expect(Object.keys(migrated.session)).toEqual(["session-1"])
  })
})

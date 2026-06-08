import { describe, expect, test } from "bun:test"
import { explicitLocalModel, migrateModelSelectionState, workspaceModelSelectionScope } from "./local-state"

describe("explicitLocalModel", () => {
  test("uses only user-selected model state as an override", () => {
    expect(
      explicitLocalModel({
        agent: "vela-pilot",
        model: { providerID: "litellm-cloud", modelID: "openai/deepseek-v4-flash" },
        modelSource: "user",
      }),
    ).toEqual({ providerID: "litellm-cloud", modelID: "openai/deepseek-v4-flash" })
  })

  test("does not treat legacy persisted model state as an explicit override", () => {
    expect(
      explicitLocalModel({
        agent: "vela-pilot",
        model: { providerID: "litellm-cloud", modelID: "stale-doubao" },
      }),
    ).toBeUndefined()
  })
})

describe("workspaceModelSelectionScope", () => {
  test("ignores persisted workspace model selection in a Vela task shell until the current page selects one", () => {
    const workspace = {
      agent: "vela-pilot",
      model: { providerID: "litellm-cloud", modelID: "stale-doubao" },
      modelSource: "user" as const,
    }

    expect(workspaceModelSelectionScope({ workspace, activeVelaShell: true })).toBeUndefined()
    expect(
      workspaceModelSelectionScope({
        workspace,
        draft: {
          agent: "vela-pilot",
          model: { providerID: "litellm-cloud", modelID: "openai/deepseek-v4-flash" },
          modelSource: "user",
        },
        activeVelaShell: true,
      })?.model,
    ).toEqual({ providerID: "litellm-cloud", modelID: "openai/deepseek-v4-flash" })
  })

  test("keeps persisted workspace model selection for a normal OpenCode shell", () => {
    const workspace = {
      agent: "general",
      model: { providerID: "litellm-cloud", modelID: "manual-model" },
      modelSource: "user" as const,
    }

    expect(workspaceModelSelectionScope({ workspace, activeVelaShell: false })).toBe(workspace)
  })
})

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

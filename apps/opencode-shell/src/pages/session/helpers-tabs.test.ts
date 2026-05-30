import { describe, expect, test } from "vitest"
import { createMemo, createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import { createSessionTabs } from "./helpers"

describe("createSessionTabs Vela artifacts", () => {
  test("treats Vela artifacts as a shell panel tab instead of a file tab", () => {
    createRoot((dispose) => {
      const [state] = createStore({
        active: "artifact" as string | undefined,
        all: ["artifact", "file://src/a.ts"],
      })
      const tabs = createMemo(() => ({ active: () => state.active, all: () => state.all }))
      const result = createSessionTabs({
        tabs,
        pathFromTab: (tab) => (tab.startsWith("file://") ? tab.slice("file://".length) : undefined),
        normalizeTab: (tab) => (tab.startsWith("file://") ? `norm:${tab.slice("file://".length)}` : tab),
        artifacts: () => true,
      })

      expect(result.artifactsOpen()).toBe(true)
      expect(result.activeTab()).toBe("artifact")
      expect(result.activeFileTab()).toBeUndefined()
      expect(result.openedTabs()).toEqual(["norm:src/a.ts"])
      expect(result.closableTab()).toBe("artifact")
      dispose()
    })
  })
})

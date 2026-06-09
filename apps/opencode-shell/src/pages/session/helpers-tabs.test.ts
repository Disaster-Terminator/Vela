import { describe, expect, test } from "vitest"
import { createMemo, createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import { createSessionTabs } from "./helpers"

describe("createSessionTabs Vela artifacts", () => {
  test("pins available Vela artifacts as the default shell panel tab", () => {
    createRoot((dispose) => {
      const [state] = createStore({
        active: undefined as string | undefined,
        all: [] as string[],
      })
      const tabs = createMemo(() => ({ active: () => state.active, all: () => state.all }))
      const result = createSessionTabs({
        tabs,
        pathFromTab: () => undefined,
        normalizeTab: (tab) => tab,
        artifacts: () => true,
        context: () => true,
        review: () => true,
        hasReview: () => true,
      })

      expect(result.artifactsOpen()).toBe(true)
      expect(result.activeTab()).toBe("artifact")
      expect(result.closableTab()).toBeUndefined()
      dispose()
    })
  })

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
      expect(result.closableTab()).toBeUndefined()
      dispose()
    })
  })

  test("keeps pinned context visible without making it the default fallback over review", () => {
    createRoot((dispose) => {
      const [state] = createStore({
        active: undefined as string | undefined,
        all: [] as string[],
      })
      const tabs = createMemo(() => ({ active: () => state.active, all: () => state.all }))
      const result = createSessionTabs({
        tabs,
        pathFromTab: () => undefined,
        normalizeTab: (tab) => tab,
        review: () => true,
        hasReview: () => true,
        context: () => true,
      })

      expect(result.contextOpen()).toBe(true)
      expect(result.activeTab()).toBe("review")
      expect(result.closableTab()).toBeUndefined()
      dispose()
    })
  })

  test("does not mark pinned context as closable when it is active", () => {
    createRoot((dispose) => {
      const [state] = createStore({
        active: "context" as string | undefined,
        all: [] as string[],
      })
      const tabs = createMemo(() => ({ active: () => state.active, all: () => state.all }))
      const result = createSessionTabs({
        tabs,
        pathFromTab: () => undefined,
        normalizeTab: (tab) => tab,
        context: () => true,
      })

      expect(result.contextOpen()).toBe(true)
      expect(result.activeTab()).toBe("context")
      expect(result.closableTab()).toBeUndefined()
      dispose()
    })
  })
})

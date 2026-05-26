import { describe, expect, it } from "vitest";
import { readRememberedTaskView, rememberTaskView, taskViewFromSearchParams, type TaskViewStorage } from "../src/homeViewPreference.js";

describe("home task view preference", () => {
  it("uses the URL view when present and falls back to the remembered tab", () => {
    const storage = memoryStorage({ "vela.home.taskView": "archived" });

    expect(taskViewFromSearchParams(new URLSearchParams("view=active"), storage)).toBe("active");
    expect(taskViewFromSearchParams(new URLSearchParams("view=archived"), storage)).toBe("archived");
    expect(taskViewFromSearchParams(new URLSearchParams(), storage)).toBe("archived");
  });

  it("ignores invalid remembered values and persists only supported task views", () => {
    const storage = memoryStorage({ "vela.home.taskView": "deleted" });

    expect(readRememberedTaskView(storage)).toBe("active");

    rememberTaskView("archived", storage);
    expect(storage.getItem("vela.home.taskView")).toBe("archived");

    rememberTaskView("active", storage);
    expect(storage.getItem("vela.home.taskView")).toBe("active");
  });

  it("falls back to active when browser storage is unavailable", () => {
    expect(readRememberedTaskView(null)).toBe("active");
    expect(readRememberedTaskView(undefined)).toBe("active");
    expect(taskViewFromSearchParams(new URLSearchParams(), null)).toBe("active");
  });
});

function memoryStorage(initial: Record<string, string> = {}): TaskViewStorage {
  const values = { ...initial };
  return {
    getItem(key) {
      return values[key] ?? null;
    },
    setItem(key, value) {
      values[key] = value;
    }
  };
}

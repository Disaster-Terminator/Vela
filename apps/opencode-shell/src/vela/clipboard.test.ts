import { describe, expect, it, vi } from "vitest"
import { copyTextToClipboard } from "./clipboard"

describe("Vela clipboard helpers", () => {
  it("uses the async clipboard API when available", async () => {
    const writeText = vi.fn(async () => undefined)

    await expect(copyTextToClipboard("vela_trace=task-1", { navigator: { clipboard: { writeText } } })).resolves.toBe(true)

    expect(writeText).toHaveBeenCalledWith("vela_trace=task-1")
  })

  it("falls back to a temporary textarea when async clipboard is unavailable", async () => {
    const textarea = {
      value: "",
      style: {},
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
    }
    const body = {
      appendChild: vi.fn(),
      removeChild: vi.fn(),
    }
    const execCommand = vi.fn(() => true)

    await expect(
      copyTextToClipboard("vela_trace=task-1", {
        document: {
          body,
          createElement: vi.fn(() => textarea),
          execCommand,
        },
      }),
    ).resolves.toBe(true)

    expect(textarea.value).toBe("vela_trace=task-1")
    expect(textarea.select).toHaveBeenCalled()
    expect(execCommand).toHaveBeenCalledWith("copy")
    expect(body.removeChild).toHaveBeenCalledWith(textarea)
  })
})

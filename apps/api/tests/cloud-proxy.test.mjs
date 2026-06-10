import { describe, expect, it } from "vitest";
import { resolveProxyTarget } from "../../../deploy/cloud/vela-cloud-proxy.mjs";

describe("Vela cloud proxy routes", () => {
  it("routes OpenCode server API through /opencode-server with the prefix stripped", () => {
    const target = resolveProxyTarget("/opencode-server/event?directory=%2Fworktree");

    expect(target.route.prefix).toBe("/opencode-server/");
    expect(target.route.target.toString()).toBe("http://127.0.0.1:4096/");
    expect(target.targetPath).toBe("/event?directory=%2Fworktree");
  });

  it("keeps the OpenCode app route separate from the OpenCode server API route", () => {
    const target = resolveProxyTarget("/opencode/workspace/session");

    expect(target.route.prefix).toBe("/opencode/");
    expect(target.route.target.toString()).toBe("http://127.0.0.1:5174/");
    expect(target.targetPath).toBe("/opencode/workspace/session");
  });

  it("preserves the OpenCode app public base for task session URLs", () => {
    const target = resolveProxyTarget(
      "/opencode/L2RhdGEvd29ya3RyZWVzL3Rhc2s/session/ses_123?server_url=https%3A%2F%2Fvela.example.com%2Fopencode-server"
    );

    expect(target.route.prefix).toBe("/opencode/");
    expect(target.route.target.toString()).toBe("http://127.0.0.1:5174/");
    expect(target.targetPath).toBe(
      "/opencode/L2RhdGEvd29ya3RyZWVzL3Rhc2s/session/ses_123?server_url=https%3A%2F%2Fvela.example.com%2Fopencode-server"
    );
  });
});

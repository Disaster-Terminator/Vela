import { describe, expect, it } from "vitest";
import { createOpenCodeDemoExecutor } from "../src/index.js";

describe("OpenCode demo executor", () => {
  it("creates a restricted execution session, sends the execution contract, and reads diff", async () => {
    const calls: string[] = [];
    const executor = createOpenCodeDemoExecutor({
      client: {
        async createSession(input) {
          calls.push(`create:${input.title}:${input.permission?.length ?? 0}`);
          return { id: "session-1" };
        },
        async promptAsync(sessionId, input) {
          calls.push(`prompt:${sessionId}:${input.agent}:${JSON.stringify(input.parts).includes("Article word count")}`);
        },
        async prompt() {
          return undefined;
        },
        async getSessionStatus() {
          return {};
        },
        async listPermissions() {
          return [];
        },
        async listQuestions() {
          return [];
        },
        async respondPermission() {
          return true;
        },
        async respondQuestion() {
          return true;
        },
        async rejectQuestion() {
          return true;
        },
        async abort() {
          return true;
        },
        async getDiff(sessionId) {
          calls.push(`diff:${sessionId}`);
          return [{ path: "frontend/src/routes/Article/Article.jsx" }];
        },
        async dispose() {
          return true;
        }
      },
      waitMs: 0,
      sleep: async () => undefined
    });

    const result = await executor({
      task: {
        id: "task-demo",
        title: "Article word count",
        stage: "executing",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      worktreePath: "/tmp/worktree",
      worktree: { taskId: "task-demo", branch: "vela/task-demo", path: "/tmp/worktree", baseSha: "base" },
      dsl: {
        schemaVersion: "vela.dsl.v1",
        intent: "frontend.display_derived_field",
        entity: "Article",
        layers: ["frontend"],
        surfaces: [{ kind: "article_detail", route: "/article/:slug", componentHint: "Article" }],
        fields: [{ name: "wordCount", source: "derived:Article.body" }],
        constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
        acceptanceCriteria: ["正文下方展示字数"],
        verify: { commands: ["npm run test"] }
      },
      executionContract: {
        schemaVersion: "vela.execution.v1",
        taskId: "task-demo",
        worktreePath: "/tmp/worktree",
        runtime: {
          kind: "opencode",
          bindingId: "runtime-demo",
          worktreeId: "worktree-demo",
          primarySessionRef: { provider: "opencode", rawId: "pending-task-demo" },
          executionRunId: "execution-demo"
        },
        runtimePolicy: {
          permissionMode: "accept_edits_with_escalation",
          subagentPolicy: "disabled",
          eventScope: "primary_session"
        },
        sourceArtifactVersions: {
          requirement: { id: "req", version: 1 },
          dsl: { id: "dsl", version: 1 },
          contextManifest: { id: "ctx", version: 1 },
          plan: { id: "plan", version: 1 }
        },
        skillContract: { id: "frontend-display-derived-field", hash: "sha256:skill" },
        requirementArtifactId: "req",
        dslArtifactId: "dsl",
        contextManifestArtifactId: "ctx",
        planArtifactId: "plan",
        skillPolicy: { allowedFileGlobs: ["frontend/src/**"], forbiddenFileGlobs: ["backend/**"], maxFilesChanged: 4 },
        instructions: "Article word count"
      }
    });

    expect(calls[0]).toMatch(/^create:Vela execution task-demo:\d+$/);
    expect(Number(calls[0]?.split(":").at(-1))).toBeGreaterThan(0);
    expect(calls.slice(1)).toEqual(["prompt:session-1:build:true", "diff:session-1"]);
    expect(result.logs).toContain("opencode session: session-1");
    expect(result.logs).toContain("opencode diff shape: array");
  });
});

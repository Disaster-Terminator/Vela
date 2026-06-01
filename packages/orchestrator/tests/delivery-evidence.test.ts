import { describe, expect, it } from "vitest";
import { validateDeliveryEvidence } from "../src/delivery-evidence.js";

describe("validateDeliveryEvidence", () => {
  it("fails production changes without test changes or exemption", () => {
    const result = validateDeliveryEvidence({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "展示最后编辑时间",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["展示 updatedAt"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      },
      change: {
        schemaVersion: "vela.change.v1",
        baseSha: "base",
        headSha: "head",
        filesChanged: [{ path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" }],
        diffSummary: "changed Article",
        patch: "diff",
        forbiddenFilesTouched: [],
        riskFlags: [],
        auditStatus: "passed"
      },
      verify: {
        schemaVersion: "vela.verify.v1",
        commands: [{ command: "npm run test", cwd: "/repo", required: true, exitCode: 0, durationMs: 1, status: "passed" }],
        status: "passed"
      }
    });

    expect(result.status).toBe("needs_repair");
    expect(result.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: "missing_behavior_test_change" })]));
  });

  it("requires plan revision when execution changes an unplanned production file", () => {
    const result = validateDeliveryEvidence({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "展示最后编辑时间",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["展示 updatedAt"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      },
      executionPolicy: {
        source: "accepted_plan",
        plannedFiles: [
          {
            path: "frontend/src/routes/Article/Article.jsx",
            operation: "modify",
            reason: "Selected by plan"
          }
        ],
        safetyDenyGlobs: [".git/**", "node_modules/**"],
        requiresPlanRevisionWhen: ["touch_outside_planned_files"],
        maxUnplannedTestFiles: 2
      },
      change: {
        schemaVersion: "vela.change.v1",
        baseSha: "base",
        headSha: "head",
        filesChanged: [
          { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
          { path: "backend/controllers/articles.js", changeType: "modify" }
        ],
        diffSummary: "changed frontend and backend",
        patch: "diff",
        forbiddenFilesTouched: [],
        riskFlags: [],
        auditStatus: "passed"
      },
      verify: {
        schemaVersion: "vela.verify.v1",
        commands: [{ command: "npm run test", cwd: "/repo", required: true, exitCode: 0, durationMs: 1, status: "passed" }],
        status: "passed"
      }
    });

    expect(result.status).toBe("needs_plan_revision");
    expect(result.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: "unplanned_production_file_changed" })]));
  });

  it("passes production changes with test changes and verifier evidence", () => {
    const result = validateDeliveryEvidence({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "展示最后编辑时间",
        files: ["frontend/src/routes/Article/Article.jsx", "frontend/src/routes/Article/Article.test.jsx"],
        steps: ["展示 updatedAt", "新增行为测试"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      },
      change: {
        schemaVersion: "vela.change.v1",
        baseSha: "base",
        headSha: "head",
        filesChanged: [
          { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
          { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "add" }
        ],
        diffSummary: "changed Article and test",
        patch: "diff",
        forbiddenFilesTouched: [],
        riskFlags: [],
        auditStatus: "passed"
      },
      verify: {
        schemaVersion: "vela.verify.v1",
        commands: [{ command: "npm run test", cwd: "/repo", required: true, exitCode: 0, durationMs: 1, status: "passed" }],
        status: "passed"
      }
    });

    expect(result).toEqual({ status: "passed", issues: [] });
  });
});

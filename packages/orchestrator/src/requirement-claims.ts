import type { RequirementArtifact, RequirementBoundaryClaim } from "@vela/core";

type ClaimKind = RequirementBoundaryClaim["kind"];
type ClaimSource = RequirementBoundaryClaim["source"];

export function buildRequirementBoundaryClaims(requirement: RequirementArtifact): RequirementBoundaryClaim[] {
  const claims: RequirementBoundaryClaim[] = [];
  const userText = requirement.rawRequirement.trim();
  const clarificationText = requirement.clarificationAnswers.map((answer) => String(answer.value ?? "")).join("\n");
  const inferredText = [requirement.summary, ...requirement.inScope, ...requirement.acceptanceCriteria].join("\n");

  addClaim(claims, "frontend_display", userText, "user", /展示|页面|详情|UI|frontend|前端/i);
  addClaim(claims, "backend_api", userText, "user", /后端|API|接口|server|backend|controller/i);
  addClaim(claims, "data_freshness", userText, "user", /刷新|实时|最新|后端保证|update\s*(?:会|should|must)?.{0,12}刷新|更新时间必须|fresh/i);
  addClaim(claims, "persistence", userText, "user", /数据库|持久|保存|落库|Sequelize|model|schema/i);
  addClaim(claims, "authz", userText, "user", /权限|授权|authz|认证|登录/i);
  addClaim(claims, "test_required", userText, "user", /测试|用例|覆盖|test|spec|vitest|jest|pytest|playwright/i);
  addClaim(claims, "no_fake_data", userText, "user", /不能.*(?:假数据|mock|fake)|真实数据|不要.*(?:mock|fake)/i);

  addClaim(claims, "backend_api", clarificationText, "clarification", /后端|API|接口|server|backend|controller/i);
  addClaim(claims, "data_freshness", clarificationText, "clarification", /刷新|实时|最新|后端保证|update\s*(?:会|should|must)?.{0,12}刷新|更新时间必须/i);
  addClaim(claims, "test_required", clarificationText, "clarification", /测试|用例|覆盖|test|spec/i);

  addClaim(claims, "frontend_display", inferredText, "inferred", /展示|页面|详情|UI|frontend|前端/i, "should");
  addClaim(claims, "test_required", inferredText, "inferred", /测试|用例|覆盖|test|spec/i, "should");

  return claims;
}

function addClaim(
  claims: RequirementBoundaryClaim[],
  kind: ClaimKind,
  text: string,
  source: ClaimSource,
  pattern: RegExp,
  strength: RequirementBoundaryClaim["strength"] = "must"
): void {
  const evidenceSpan = firstEvidenceSpan(text, pattern);
  if (!evidenceSpan) {
    return;
  }
  if (claims.some((claim) => claim.kind === kind && claim.source === source)) {
    return;
  }
  claims.push({
    id: `${kind}:${claims.filter((claim) => claim.kind === kind).length + 1}`,
    kind,
    text: summarizeClaim(kind, evidenceSpan),
    source,
    strength,
    evidenceSpan
  });
}

function firstEvidenceSpan(text: string, pattern: RegExp): string | undefined {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.find((line) => pattern.test(line));
}

function summarizeClaim(kind: ClaimKind, evidenceSpan: string): string {
  const prefix: Record<ClaimKind, string> = {
    frontend_display: "Frontend display requirement",
    backend_api: "Backend/API requirement",
    persistence: "Persistence requirement",
    data_freshness: "Data freshness requirement",
    authz: "Authorization requirement",
    test_required: "Test requirement",
    no_fake_data: "No fake data requirement"
  };
  return `${prefix[kind]}: ${evidenceSpan}`;
}

export function taskStageLabel(stage: string): string {
  const labels: Record<string, string> = {
    created: "已创建",
    clarifying: "确认中",
    requirement_ready: "需求就绪",
    dsl_ready: "DSL 就绪",
    skill_matched: "已匹配",
    planning: "规划中",
    waiting_user: "待确认",
    waiting_permission: "待授权",
    executing: "执行中",
    diff_ready: "待审查",
    audit_passed: "审查通过",
    verifying: "验证中",
    verified: "已验证",
    pr_ready: "可建 PR",
    pr_created: "PR 已创建",
    failed: "失败",
    cancelled: "已取消"
  };
  return labels[stage] ?? stage;
}

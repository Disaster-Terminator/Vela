import { VELA_PLAN_READY_MARKER } from "./workflow-ids.js";

export type VelaCommandGateInput = {
  command: string;
  taskId?: string;
  planPath?: string;
  planText?: string;
};

export type VelaCommandGateResult =
  | { ok: true }
  | { ok: false; reason: "missing_task_id" | "wrong_plan_path" | "plan_not_ready" | "plan_has_blockers" | "plan_has_uncited_confirmed_decisions" };

function confirmedDecisionSection(planText: string) {
  const match = planText.match(/(?:^|\n)##\s*(?:已确认决策|Confirmed Decisions)\s*\n(?<body>[\s\S]*?)(?=\n##\s|$)/i);
  return match?.groups?.body ?? "";
}

function uncitedConfirmedDecisionLines(planText: string) {
  return confirmedDecisionSection(planText)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^-\s+/.test(line))
    .filter((line) => !/\[(?:需求原文|用户回答|仓库约束|requirement|user answer|repo evidence)\]/i.test(line) && !/来源[:：]/.test(line));
}

export function evaluatePlanToBuildGate(input: VelaCommandGateInput): VelaCommandGateResult {
  const taskId = input.taskId?.trim();
  if (!taskId) {
    return { ok: false, reason: "missing_task_id" };
  }

  const planPath = input.planPath?.replace(/\\/g, "/");
  if (planPath !== ".vela/plan.md") {
    return { ok: false, reason: "wrong_plan_path" };
  }

  if (!input.planText?.includes(VELA_PLAN_READY_MARKER)) {
    return { ok: false, reason: "plan_not_ready" };
  }

  if (/阻塞问题|待澄清|blocking question/i.test(input.planText)) {
    return { ok: false, reason: "plan_has_blockers" };
  }

  if (uncitedConfirmedDecisionLines(input.planText).length > 0) {
    return { ok: false, reason: "plan_has_uncited_confirmed_decisions" };
  }

  return { ok: true };
}

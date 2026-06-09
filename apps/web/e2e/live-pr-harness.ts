import type { Page } from "@playwright/test";

export type LiveAgentRecorder = {
  push(event: string, data?: Record<string, unknown>): void;
};

export type QuestionAnswerMode = "clarifying" | "plan-ready";

const noopRecorder: LiveAgentRecorder = { push() {} };

export async function answerVisibleQuestionWithFirstOption(
  page: Page,
  recorder: LiveAgentRecorder = noopRecorder,
  mode: QuestionAnswerMode = "plan-ready"
): Promise<boolean> {
  if (await answerOpenCodeQuestionDockWithFirstOption(page, recorder, mode)) {
    return true;
  }

  const wizard = page.locator('[data-question-wizard="true"]').first();
  if (!(await wizard.isVisible({ timeout: 1000 }).catch(() => false))) {
    return false;
  }
  recorder.push("question_wizard_detected");
  const labels = await wizard
    .locator("[data-question-option]")
    .evaluateAll((options) => options.map((option) => option.getAttribute("data-question-option") ?? option.textContent ?? ""));
  if (mode === "clarifying" && isVelaPlanDecision(labels)) {
    recorder.push("vela_plan_question_deferred", { surface: "wizard" });
    return false;
  }

  for (let step = 0; step < 12; step += 1) {
    const confirmation = wizard.locator('[data-question-confirmation="true"]').first();
    if (await confirmation.isVisible({ timeout: 500 }).catch(() => false)) {
      await wizard.locator('[data-action="answer-question"]').first().click();
      recorder.push("question_answer_clicked");
      await wizard.waitFor({ state: "hidden", timeout: 30_000 }).catch(() => undefined);
      return !(await wizard.isVisible({ timeout: 500 }).catch(() => false));
    }

    const option = wizard.locator("[data-question-option]").first();
    if (!(await option.isVisible({ timeout: 1000 }).catch(() => false))) {
      recorder.push("question_option_missing");
      return false;
    }
    const label = await option.getAttribute("data-question-option");
    await option.click();
    recorder.push("question_first_option_clicked", { label: label ?? "" });

    if (await confirmation.isVisible({ timeout: 500 }).catch(() => false)) {
      continue;
    }

    const next = wizard.locator('[data-action="next-question"]').first();
    if (await next.isVisible({ timeout: 500 }).catch(() => false)) {
      await next.click();
      recorder.push("question_next_clicked");
    }
  }

  recorder.push("question_wizard_timeout");
  return false;
}

async function answerOpenCodeQuestionDockWithFirstOption(page: Page, recorder: LiveAgentRecorder, mode: QuestionAnswerMode): Promise<boolean> {
  const dock = page.locator('[data-component="session-prompt-dock"] [data-component="dock-prompt"][data-kind="question"]').first();
  if (!(await dock.isVisible({ timeout: 1000 }).catch(() => false))) {
    return false;
  }
  recorder.push("opencode_question_dock_detected");
  const labels = await dock.locator('[data-slot="question-option"]:not([data-custom="true"]) [data-slot="option-label"]').allTextContents();
  if (mode === "clarifying" && isVelaPlanDecision(labels)) {
    recorder.push("vela_plan_question_deferred", { surface: "opencode-dock" });
    return false;
  }

  for (let step = 0; step < 12; step += 1) {
    const option = dock.locator('[data-slot="question-option"]:not([data-custom="true"])').first();
    if (!(await option.isVisible({ timeout: 1000 }).catch(() => false))) {
      recorder.push("opencode_question_option_missing");
      return false;
    }

    const label = (await option.locator('[data-slot="option-label"]').first().textContent().catch(() => undefined))?.trim() ?? "";
    await option.click();
    recorder.push("opencode_question_first_option_clicked", { label });

    const action = dock.locator('[data-slot="question-footer-actions"] button:not([disabled])').last();
    if (!(await action.isVisible({ timeout: 1000 }).catch(() => false))) {
      recorder.push("opencode_question_action_missing");
      return false;
    }

    await action.click();
    if (await dock.isHidden({ timeout: 2_000 }).catch(() => false)) {
      recorder.push("opencode_question_submitted");
      return true;
    }
    recorder.push("opencode_question_next_clicked");
  }

  recorder.push("opencode_question_timeout");
  return false;
}

function isVelaPlanDecision(labels: string[]): boolean {
  const normalized = labels.map((label) => label.trim()).filter(Boolean);
  return normalized.includes("执行计划") && normalized.includes("请求高标准审查") && normalized.includes("修改计划");
}

export async function submitPrefilledOpenCodePrompt(page: Page, recorder: LiveAgentRecorder = noopRecorder): Promise<boolean> {
  const composer = page.locator('[data-component="session-composer"], [data-component="session-new-composer"]').first();
  if (!(await composer.isVisible({ timeout: 10_000 }).catch(() => false))) {
    recorder.push("opencode_prefilled_prompt_composer_missing");
    return false;
  }

  const editor = composer.locator('[data-component="prompt-input"][contenteditable="true"]').first();
  if (!(await editor.isVisible({ timeout: 10_000 }).catch(() => false))) {
    recorder.push("opencode_prefilled_prompt_editor_missing");
    return false;
  }

  const text = ((await editor.textContent().catch(() => "")) ?? "").trim();
  if (!text) {
    recorder.push("opencode_prefilled_prompt_empty");
    return false;
  }

  if (!text.startsWith("vela:")) {
    recorder.push("opencode_prefilled_prompt_unexpected", { preview: text.slice(0, 120) });
    return false;
  }

  const send = composer.locator('[data-action="prompt-submit"]').first();
  if (!(await send.isVisible({ timeout: 10_000 }).catch(() => false))) {
    recorder.push("opencode_prefilled_prompt_send_missing");
    return false;
  }
  if (await send.isDisabled().catch(() => true)) {
    recorder.push("opencode_prefilled_prompt_send_disabled", { preview: text.slice(0, 120) });
    return false;
  }

  await send.click();
  recorder.push("opencode_prefilled_prompt_submitted", { preview: text.slice(0, 120) });
  return true;
}

export async function approveVisiblePermissionOnce(page: Page, recorder: LiveAgentRecorder = noopRecorder): Promise<boolean> {
  const permission = page.locator('[data-task-input-blocked="permission"], [data-ai-event-card="permission"]').first();
  if (!(await permission.isVisible({ timeout: 1000 }).catch(() => false))) {
    return false;
  }
  await permission.locator('[data-action="allow-permission-once"]').first().click();
  recorder.push("permission_allow_once_clicked");
  await permission.waitFor({ state: "hidden", timeout: 30_000 }).catch(() => undefined);
  return true;
}

export async function createPrFromVisibleButton(page: Page, recorder: LiveAgentRecorder = noopRecorder): Promise<boolean> {
  const button = page.locator('[data-action="create-pr"]').first();
  if (!(await button.isVisible({ timeout: 1000 }).catch(() => false))) {
    return false;
  }
  await button.click();
  recorder.push("create_pr_clicked");
  await page.locator('[data-action="view-pr"]').first().waitFor({ state: "visible", timeout: 120_000 });
  recorder.push("view_pr_visible");
  return true;
}

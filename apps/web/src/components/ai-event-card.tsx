import { Ban, Check, ChevronRight, HelpCircle, Infinity, Terminal, X } from "lucide-react";
import { useState } from "react";
import {
  advanceQuestionWizard,
  backQuestionWizard,
  questionWizardInitialState,
  questionWizardManualAnswerState,
  questionWizardNextState,
  questionWizardSubmitBody,
  type TaskPageViewModel
} from "../index.js";
import { Badge } from "./ui/badge.js";
import { Button } from "./ui/button.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card.js";
import { Textarea } from "./ui/textarea.js";

export type QuestionTranscriptEntry = NonNullable<TaskPageViewModel["transcript"][number]["question"]>;
export type ToolTranscriptEntry = NonNullable<TaskPageViewModel["transcript"][number]["tool"]>;
export type PermissionViewModel = TaskPageViewModel["permissions"][number];
export type QuestionAnswerBody = { questionId: string; answers: string[][] } | { answers: Array<{ slot: string; value: unknown }> };
export type PermissionReplyBody = { permissionId: string; reply: "once" | "always" | "reject"; message?: string };

export function QuestionRequestCard({
  question,
  endpoint,
  onAnswer,
  onReject
}: {
  question: QuestionTranscriptEntry;
  endpoint: string;
  onAnswer?: (body: QuestionAnswerBody) => void | Promise<void>;
  onReject?: () => void | Promise<void>;
}) {
  const runtimeQuestion = question.answerMode !== "clarification";
  const [wizardState, setWizardState] = useState(() => questionWizardInitialState(question));
  const [customAnswerOpen, setCustomAnswerOpen] = useState<Record<number, boolean>>({});
  const currentQuestion = question.questions[wizardState.currentIndex] ?? question.questions[0];
  const currentAnswers = wizardState.answers[wizardState.currentIndex] ?? [];
  const currentCustomAnswer = currentAnswers.length === 1 && !currentQuestion?.options.some((option) => option.label === currentAnswers[0]) ? (currentAnswers[0] ?? "") : "";
  const currentCustomAnswerOpen = Boolean(customAnswerOpen[wizardState.currentIndex]) || currentCustomAnswer.length > 0;
  const submitAnswer = () => {
    void onAnswer?.(questionWizardSubmitBody(question, wizardState));
  };

  return (
    <Card
      className="ai-event-card question-request question-dock question-wizard"
      role="region"
      aria-label={runtimeQuestion ? "待确认问题" : "待澄清问题"}
      tabIndex={0}
      data-ai-event-card="question"
      data-question-wizard="true"
      data-question-id={question.questionId}
      data-current-question-index={wizardState.currentIndex}
      data-question-review={wizardState.review ? "true" : "false"}
      data-api-endpoint={endpoint}
    >
      <CardHeader>
        <CardTitle>
          <HelpCircle aria-hidden="true" size={16} />
          {runtimeQuestion ? "请确认后继续" : "确认几个细节"}
        </CardTitle>
        <CardDescription>{runtimeQuestion ? "处理后任务会继续执行。" : "回答后我会继续整理方案。"}</CardDescription>
        <div className="question-progress" aria-label={`${wizardState.review ? question.questions.length + 1 : wizardState.currentIndex + 1}/${Math.max(1, question.questions.length + 1)} 个步骤`}>
          {question.questions.map((item, index) => {
            const active = !wizardState.review && index === wizardState.currentIndex;
            const answered = (wizardState.answers[index]?.length ?? 0) > 0;
            const state = active ? "active" : answered ? "answered" : "pending";
            return (
              <button
                key={`${question.questionId}-progress-${index}`}
                type="button"
                className="question-progress-segment"
                data-question-progress-segment={index}
                data-state={state}
                data-active={active ? "true" : "false"}
                data-answered={answered ? "true" : "false"}
                aria-label={item.header || `问题 ${index + 1}`}
                onClick={() => setWizardState((state) => ({ ...state, currentIndex: index, review: false }))}
              />
            );
          })}
          <button
            type="button"
            className="question-progress-segment"
            data-question-progress-segment="review"
            data-state={wizardState.review ? "review" : "pending"}
            data-active={wizardState.review ? "true" : "false"}
            data-answered={wizardState.review ? "true" : "false"}
            aria-label="确认答案"
            onClick={() => setWizardState((state) => ({ ...state, review: true }))}
          />
        </div>
      </CardHeader>
      <CardContent>
        {wizardState.review ? (
          <div className="question-review" data-question-confirmation="true">
            <h3>确认答案</h3>
            <div className="question-review-list">
              {question.questions.map((item, index) => (
                <div key={`${question.questionId}-review-${index}`} className="question-review-item">
                  <span>{item.header || `问题 ${index + 1}`}</span>
                  <p>{item.question}</p>
                  <small>{(wizardState.answers[index] ?? []).join("，") || "未回答"}</small>
                </div>
              ))}
            </div>
            <div className="question-actions">
              <Button type="button" size="sm" variant="outline" onClick={() => setWizardState((state) => backQuestionWizard(question, state))}>
                返回修改
              </Button>
              <Button type="button" size="sm" data-action="answer-question" onClick={submitAnswer}>
                确认并继续
              </Button>
            </div>
          </div>
        ) : currentQuestion ? (
          <>
            <section
              className="question-dock-item"
              data-question-index={wizardState.currentIndex}
              data-slot={currentQuestion.slot}
              data-multiple={currentQuestion.multiple ? "true" : undefined}
            >
              <div className="question-dock-header">
                <span>{currentQuestion.header || `问题 ${wizardState.currentIndex + 1}`}</span>
                <small>{currentQuestion.multiple ? "可多选" : "单选"}</small>
              </div>
              <p>{currentQuestion.question}</p>
              <div className="question-option-list">
                {currentQuestion.options.map((option) => {
                  const picked = currentAnswers.includes(option.label);
                  return (
                    <button
                      key={option.label}
                      type="button"
                    className="question-option"
                    data-question-option={option.label}
                    data-picked={picked ? "true" : "false"}
                    data-recommended={option.recommended ? "true" : undefined}
                    role={currentQuestion.multiple ? "checkbox" : "radio"}
                      aria-checked={picked}
                      onClick={() => {
                        setCustomAnswerOpen((state) => ({ ...state, [wizardState.currentIndex]: false }));
                        setWizardState((state) => questionWizardNextState(question, state, option.label));
                      }}
                    >
                      <span className="question-option-mark" aria-hidden="true" />
                      <span className="question-option-label">{option.label}</span>
                      {option.recommended ? <span className="question-option-badge">推荐</span> : null}
                      <small>{option.description}</small>
                    </button>
                  );
                })}
                {currentQuestion.custom !== false ? (
                  <button
                    type="button"
                    className="question-option question-custom-option"
                    data-action="open-custom-answer"
                    data-picked={currentCustomAnswer ? "true" : "false"}
                    role={currentQuestion.multiple ? "checkbox" : "radio"}
                    aria-checked={currentCustomAnswer ? "true" : "false"}
                    onClick={() => setCustomAnswerOpen((state) => ({ ...state, [wizardState.currentIndex]: true }))}
                  >
                    <span className="question-option-mark" aria-hidden="true" />
                    <span className="question-option-label">手动输入答案</span>
                    <small>输入不在以上选项里的约束或偏好。</small>
                  </button>
                ) : null}
              </div>
              {currentQuestion.custom !== false && currentCustomAnswerOpen ? (
                <Textarea
                  name={question.answerMode === "clarification" ? `clarification-${wizardState.currentIndex}-custom` : `question-${wizardState.currentIndex}-custom`}
                  placeholder="手动输入答案"
                  data-custom-answer-input="true"
                  value={currentCustomAnswer}
                  onChange={(event) => setWizardState((state) => questionWizardManualAnswerState(question, state, event.currentTarget.value))}
                />
              ) : null}
            </section>
            <div className="question-actions">
              {wizardState.currentIndex > 0 ? (
                <Button type="button" size="sm" variant="outline" onClick={() => setWizardState((state) => backQuestionWizard(question, state))}>
                  上一步
                </Button>
              ) : null}
              <Button type="button" size="sm" data-action="next-question" onClick={() => setWizardState((state) => advanceQuestionWizard(question, state))}>
                {wizardState.currentIndex >= question.questions.length - 1 ? "查看确认" : "继续"}
              </Button>
              {runtimeQuestion ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-action="reject-question"
                  data-api-endpoint={`${endpoint}/${question.questionId}/reject`}
                  onClick={() => void onReject?.()}
                >
                  <Ban aria-hidden="true" size={14} />
                  取消
                </Button>
              ) : null}
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function PermissionRequestCard({
  permission,
  endpoint,
  onResolve
}: {
  permission: PermissionViewModel;
  endpoint: string;
  onResolve?: (reply: PermissionReplyBody) => void | Promise<void>;
}) {
  const [rejectMessage, setRejectMessage] = useState("");
  return (
    <Card className="ai-event-card permission-request" data-ai-event-card="permission" data-permission-id={permission.id}>
      <CardHeader>
        <CardTitle>
          <ChevronRight aria-hidden="true" size={16} />
          确认操作权限
        </CardTitle>
        <CardDescription>{permission.risk || permission.title}</CardDescription>
      </CardHeader>
      <CardContent>
        {permission.command ? <code>{permission.command}</code> : null}
        {permission.patterns && permission.patterns.length > 0 ? (
          <div className="permission-patterns">
            {permission.patterns.map((pattern) => (
              <code key={pattern}>{pattern}</code>
            ))}
          </div>
        ) : null}
        {permission.always && permission.always.length > 0 ? (
          <div className="permission-always">
            <p>始终允许会放行这些模式：</p>
            {permission.always.map((pattern) => (
              <code key={pattern}>{pattern}</code>
            ))}
          </div>
        ) : null}
        <Textarea
          name="permission-reject-message"
          placeholder="拒绝时可补充原因"
          value={rejectMessage}
          onChange={(event) => setRejectMessage(event.currentTarget.value)}
        />
        <div className="permission-actions">
          <Button type="button" data-action="allow-permission-once" data-api-endpoint={endpoint} onClick={() => void onResolve?.({ permissionId: permission.id, reply: "once" })}>
            <Check aria-hidden="true" size={14} />
            允许一次
          </Button>
          <Button type="button" variant="outline" data-action="allow-permission-always" data-api-endpoint={endpoint} onClick={() => void onResolve?.({ permissionId: permission.id, reply: "always" })}>
            <Infinity aria-hidden="true" size={14} />
            始终允许
          </Button>
          <Button
            type="button"
            variant="outline"
            data-action="reject-permission"
            data-api-endpoint={endpoint}
            onClick={() => void onResolve?.({ permissionId: permission.id, reply: "reject", message: rejectMessage.trim() || undefined })}
          >
            <X aria-hidden="true" size={14} />
            拒绝
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function ToolEventCard({ tool }: { tool: ToolTranscriptEntry }) {
  const status = tool.status ?? "updated";
  return (
    <Card className="ai-event-card tool-event" data-ai-event-card="tool" data-tool-status={status}>
      <CardHeader>
        <CardTitle>
          <Terminal aria-hidden="true" size={16} />
          {tool.title || tool.command || tool.tool || "Tool call"}
        </CardTitle>
        <CardDescription>{tool.subtype}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="tool-event-meta">
          {tool.tool ? <Badge variant="secondary">{tool.tool}</Badge> : null}
          <Badge variant={status === "completed" ? "default" : "secondary"}>{status}</Badge>
        </div>
        {tool.command ? <code>{tool.command}</code> : null}
      </CardContent>
    </Card>
  );
}

import { Ban, Check, ChevronRight, HelpCircle, Infinity, Terminal, X } from "lucide-react";
import { useState } from "react";
import type { TaskPageViewModel } from "../index.js";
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
  return (
    <Card className="ai-event-card question-request question-dock" data-ai-event-card="question" data-question-id={question.questionId} data-api-endpoint={endpoint}>
      <CardHeader>
        <CardTitle>
          <HelpCircle aria-hidden="true" size={16} />
          {runtimeQuestion ? "请确认后继续" : "确认几个细节"}
        </CardTitle>
        <CardDescription>{runtimeQuestion ? "处理后任务会继续执行。" : "回答后我会继续整理方案。"}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const answers = question.questions.map((item, index) => [
              ...form.getAll(`question-${index}`).map(String),
              ...form.getAll(`clarification-${index}`).map(String),
              ...form.getAll(`question-${index}-custom`).map(String).filter((value) => value.trim().length > 0),
              ...form.getAll(`clarification-${index}-custom`).map(String).filter((value) => value.trim().length > 0)
            ]);
            if (question.answerMode === "clarification") {
              void onAnswer?.({
                answers: question.questions.map((item, index) => ({
                  slot: item.slot ?? `clarification-${index + 1}`,
                  value: answers[index] && answers[index].length > 1 ? answers[index] : (answers[index]?.[0] ?? "")
                }))
              });
              return;
            }
            void onAnswer?.({ questionId: question.questionId, answers });
          }}
        >
          {question.questions.map((item, index) => (
            <section
              key={`${question.questionId}-${index}`}
              className="question-dock-item"
              data-question-index={index}
              data-slot={item.slot}
              data-multiple={item.multiple ? "true" : undefined}
            >
              <div className="question-dock-header">
              <span>{item.header || `问题 ${index + 1}`}</span>
                <small>{item.multiple ? "可多选" : "单选"}</small>
              </div>
              <p>{item.question}</p>
              <div className="question-option-list">
                {item.options.map((option) => (
                  <label key={option.label} className="question-option" data-question-option={option.label}>
                    <input type={item.multiple ? "checkbox" : "radio"} name={question.answerMode === "clarification" ? `clarification-${index}` : `question-${index}`} value={option.label} />
                    <span className="question-option-label">{option.label}</span>
                    <small>{option.description}</small>
                  </label>
                ))}
              </div>
              {item.custom !== false ? (
                <Textarea name={question.answerMode === "clarification" ? `clarification-${index}-custom` : `question-${index}-custom`} placeholder="自定义回答" />
              ) : null}
            </section>
          ))}
          <div className="question-actions">
            <Button type="submit" size="sm" data-action="answer-question">
              回答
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
        </form>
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

import { Check, ChevronRight, HelpCircle, Terminal, X } from "lucide-react";
import type { TaskPageViewModel } from "../index.js";
import { Badge } from "./ui/badge.js";
import { Button } from "./ui/button.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card.js";
import { Input } from "./ui/input.js";

export type QuestionTranscriptEntry = NonNullable<TaskPageViewModel["transcript"][number]["question"]>;
export type ToolTranscriptEntry = NonNullable<TaskPageViewModel["transcript"][number]["tool"]>;
export type PermissionViewModel = TaskPageViewModel["permissions"][number];
export type QuestionAnswerBody = { questionId: string; answers: string[][] } | { answers: Array<{ slot: string; value: unknown }> };

export function QuestionRequestCard({
  question,
  endpoint,
  onAnswer
}: {
  question: QuestionTranscriptEntry;
  endpoint: string;
  onAnswer?: (body: QuestionAnswerBody) => void | Promise<void>;
}) {
  return (
    <Card className="ai-event-card question-request" data-ai-event-card="question" data-question-id={question.questionId} data-api-endpoint={endpoint}>
      <CardHeader>
        <CardTitle>
          <HelpCircle aria-hidden="true" size={16} />
          Clarification requested
        </CardTitle>
        <CardDescription>{question.answerMode === "clarification" ? "Vela is waiting for requirement clarification before continuing." : "OpenCode is waiting for user input before continuing."}</CardDescription>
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
            <fieldset key={`${question.questionId}-${index}`} data-question-index={index} data-multiple={item.multiple ? "true" : undefined}>
              <legend>{item.header || item.question}</legend>
              <p>{item.question}</p>
              {item.options.map((option) => (
                <label key={option.label}>
                  <input type={item.multiple ? "checkbox" : "radio"} name={question.answerMode === "clarification" ? `clarification-${index}` : `question-${index}`} value={option.label} />
                  <span>{option.label}</span>
                  <small>{option.description}</small>
                </label>
              ))}
              {item.custom !== false ? <Input name={question.answerMode === "clarification" ? `clarification-${index}-custom` : `question-${index}-custom`} placeholder="自定义回答" /> : null}
            </fieldset>
          ))}
          <Button type="submit" size="sm" data-action="answer-question">
            Answer
          </Button>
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
  onResolve?: (decision: "allow" | "deny") => void | Promise<void>;
}) {
  return (
    <Card className="ai-event-card permission-request" data-ai-event-card="permission" data-permission-id={permission.id}>
      <CardHeader>
        <CardTitle>
          <ChevronRight aria-hidden="true" size={16} />
          {permission.title}
        </CardTitle>
        {permission.risk ? <CardDescription>{permission.risk}</CardDescription> : null}
      </CardHeader>
      <CardContent>
        {permission.command ? <code>{permission.command}</code> : null}
        <div className="permission-actions">
          <Button type="button" data-action="allow-permission" data-api-endpoint={endpoint} onClick={() => void onResolve?.("allow")}>
            <Check aria-hidden="true" size={14} />
            Allow
          </Button>
          <Button type="button" variant="outline" data-action="deny-permission" data-api-endpoint={endpoint} onClick={() => void onResolve?.("deny")}>
            <X aria-hidden="true" size={14} />
            Deny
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

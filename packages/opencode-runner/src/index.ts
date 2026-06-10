import { spawn as nodeSpawn } from "node:child_process";
import { createOpencodeClient } from "@opencode-ai/sdk";
import { createOpencodeClient as createOpencodeV2Client } from "@opencode-ai/sdk/v2";
import {
  buildPilotPermissionRules,
  buildStagePermissionRules,
  type OpenCodePermissionMode,
  type OpenCodeStage,
  type PermissionRule
} from "./permission-profiles.js";
import type { OpenCodePromptModelRef, OpenCodeSessionModelRef, PromptAsyncInput, PromptDelivery } from "./prompt-packet.js";

export {
  buildLegacyPlanningPermissionRules,
  buildPilotPermissionRules,
  buildStagePermissionRules,
  openCodePermissionProfiles,
  type OpenCodePermissionMode,
  type OpenCodePermissionProfile,
  type OpenCodeStage,
  type PermissionAction,
  type PermissionRule
} from "./permission-profiles.js";
export {
  buildPilotPrompt,
  buildVelaArtifactWorkspace,
  parseOpenCodeModelRef,
  toOpenCodeSessionModelRef,
  type OpenCodePromptModelRef,
  type OpenCodeSessionModelRef,
  type VelaArtifactWorkspace,
  type PromptAsyncInput,
  type PromptDelivery
} from "./prompt-packet.js";
export * from "./workflow-ids.js";
export * from "./profile-files.js";
export {
  isPendingOpenCodeSessionRef,
  resolveOpenCodeExecutionSession,
  type OpenCodeExecutionSession,
  type OpenCodeExecutionSessionResolution,
  type OpenCodeSessionRef,
  type ResolveOpenCodeExecutionSessionInput
} from "./session-binding.js";

export const opencodeRunnerPackageName = "@vela/opencode-runner";

export type PermissionReply = {
  reply: "once" | "always" | "reject";
  message?: string;
};

export type OpenCodePermissionRequest = {
  id: string;
  sessionID: string;
  permission: string;
  patterns: string[];
  metadata: Record<string, unknown>;
  always: string[];
  tool?: {
    messageID: string;
    callID: string;
  };
};

export type OpenCodeQuestionRequest = {
  id: string;
  sessionID: string;
  questions: Array<{
    header: string;
    question: string;
    options: Array<{ label: string; description: string }>;
    multiple?: boolean;
    custom?: boolean;
  }>;
  tool?: {
    messageID: string;
    callID: string;
  };
};

export type OpenCodeSession = {
  id: string;
  parentID?: string | null;
  title?: string;
};

export type OpenCodeSessionStatus = { type: "idle" } | { type: "busy" } | { type: "retry"; attempt: number; message: string; next: number };
export type OpenCodeSessionStatusMap = Record<string, OpenCodeSessionStatus>;
export type OpenCodeSessionMessage = {
  info?: {
    role?: string;
    [key: string]: unknown;
  };
  parts?: unknown[];
  [key: string]: unknown;
};

export type OpenCodeSessionCommandInput = {
  command: string;
  arguments?: string;
  agent?: string;
  model?: string | OpenCodePromptModelRef | OpenCodeSessionModelRef;
  variant?: string;
  parts?: Array<Record<string, unknown>>;
};

export type OpenCodeHttpClientOptions = {
  baseUrl: string;
  worktreePath: string;
  fetch?: FetchLike;
  sdkFactory?: OpenCodeSdkTransportFactory | false;
};

export type OpenCodeEventSubscribeOptions = OpenCodeHttpClientOptions & {
  signal?: AbortSignal;
};

export type OpenCodeSdkTransportFactory = (input: { baseUrl: string; directory: string; fetch?: FetchLike }) => OpenCodeSdkTransport;

export type OpenCodeSdkTransport = {
  createSession(input: {
    title?: string;
    parentID?: string;
    agent?: string;
    model?: OpenCodeSessionModelRef;
    permission?: PermissionRule[];
  }): Promise<OpenCodeSession>;
  prompt?(sessionId: string, input: PromptAsyncInput, delivery: PromptDelivery): Promise<void>;
  promptAsync(sessionId: string, input: PromptAsyncInput): Promise<void>;
  command?(sessionId: string, input: OpenCodeSessionCommandInput): Promise<void>;
  getSessionStatus(): Promise<OpenCodeSessionStatusMap>;
  abort(sessionId: string): Promise<boolean>;
  getDiff(sessionId: string): Promise<unknown>;
  dispose(): Promise<boolean>;
};

type SdkResult<T> =
  | {
      data: T;
      error?: undefined;
    }
  | {
      data?: undefined;
      error: unknown;
    };

export function createOpenCodeSdkTransport(input: { baseUrl: string; directory: string; fetch?: FetchLike }): OpenCodeSdkTransport {
  const sdkFetch = input.fetch
    ? async (resource: string | URL | Request, init?: RequestInit) => {
        const request = resource instanceof Request ? resource : new Request(resource, init);
        const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.clone().text();
        return input.fetch?.(request.url, {
          method: request.method,
          headers: request.headers,
          body: body && body.length > 0 ? body : undefined,
          signal: request.signal
        }) ?? fetch(request);
      }
    : undefined;
  const client = createOpencodeClient({
    baseUrl: input.baseUrl,
    directory: input.directory,
    fetch: sdkFetch
  });
  const v2Client = createOpencodeV2Client({
    baseUrl: input.baseUrl,
    directory: input.directory,
    fetch: sdkFetch
  });

  return {
    async createSession(sessionInput) {
      return sdkData<OpenCodeSession>(
        await client.session.create({
          body: removeUndefined(sessionInput) as never
        })
      );
    },
    async prompt(sessionId, promptInput, delivery) {
      sdkData<void>(
        await v2Client.v2.session.prompt({
          sessionID: sessionId,
          directory: input.directory,
          prompt: promptAsyncInputToPrompt(promptInput),
          delivery
        })
      );
    },
    async promptAsync(sessionId, promptInput) {
      sdkData<void>(
        await client.session.promptAsync({
          path: { id: sessionId },
          body: promptInput as never
        })
      );
    },
    async command(sessionId, commandInput) {
      const sessionClient = v2Client.v2.session as unknown as {
        command(input: {
          sessionID: string;
          directory: string;
          command: string;
          arguments: string;
          agent?: string;
          model?: string;
          variant?: string;
          parts: Array<Record<string, unknown>>;
        }): Promise<unknown>;
      };
      sdkData<void>(
        await sessionClient.command({
          sessionID: sessionId,
          directory: input.directory,
          command: commandInput.command,
          arguments: commandInput.arguments ?? "",
          agent: commandInput.agent,
          model: formatCommandModel(commandInput.model),
          variant: commandInput.variant,
          parts: commandInput.parts ?? []
        } as never)
      );
    },
    async getSessionStatus() {
      return sdkData<OpenCodeSessionStatusMap>(await client.session.status());
    },
    async abort(sessionId) {
      return sdkData<boolean>(
        await client.session.abort({
          path: { id: sessionId }
        })
      );
    },
    async getDiff(sessionId) {
      return sdkData<unknown>(
        await client.session.diff({
          path: { id: sessionId }
        })
      );
    },
    async dispose() {
      return sdkData<boolean>(await client.instance.dispose());
    }
  };
}

export type OpenCodeHttpClient = {
  createSession(input: {
    title?: string;
    parentID?: string;
    agent?: string;
    model?: OpenCodeSessionModelRef;
    permission?: PermissionRule[];
  }): Promise<OpenCodeSession>;
  updateSessionPermission(sessionId: string, permission: PermissionRule[]): Promise<void>;
  prompt(sessionId: string, input: PromptAsyncInput, delivery: PromptDelivery): Promise<void>;
  promptAsync(sessionId: string, input: PromptAsyncInput): Promise<void>;
  command(sessionId: string, input: OpenCodeSessionCommandInput): Promise<void>;
  getSessionMessages(sessionId: string): Promise<OpenCodeSessionMessage[]>;
  getSessionStatus(): Promise<OpenCodeSessionStatusMap>;
  listPermissions(): Promise<OpenCodePermissionRequest[]>;
  listQuestions(): Promise<OpenCodeQuestionRequest[]>;
  respondPermission(sessionId: string, permissionId: string, response: PermissionReply): Promise<boolean>;
  respondQuestion(sessionId: string, questionId: string, answers: string[][]): Promise<boolean>;
  rejectQuestion(sessionId: string, questionId: string): Promise<boolean>;
  abort(sessionId: string): Promise<boolean>;
  getDiff(sessionId: string): Promise<unknown>;
  dispose(): Promise<boolean>;
};

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export function createOpenCodeHttpClient(options: OpenCodeHttpClientOptions): OpenCodeHttpClient {
  const fetchImpl = options.fetch ?? fetch;
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const sdkFactory = options.sdkFactory === false ? undefined : (options.sdkFactory ?? createOpenCodeSdkTransport);
  const sdk = sdkFactory?.({ baseUrl, directory: options.worktreePath, fetch: fetchImpl });

  return {
    async createSession(input) {
      if (sdk) {
        return sdk.createSession(input);
      }
      return requestJson<OpenCodeSession>(fetchImpl, withDirectory(baseUrl, "/session", options.worktreePath), {
        method: "POST",
        body: JSON.stringify(removeUndefined(input))
      });
    },
    async updateSessionPermission(sessionId, permission) {
      await requestJson<unknown>(fetchImpl, withDirectory(baseUrl, `/session/${sessionId}`, options.worktreePath), {
        method: "PATCH",
        body: JSON.stringify({ permission })
      });
    },
    async promptAsync(sessionId, input) {
      if (sdk) {
        await sdk.promptAsync(sessionId, input);
        return;
      }
      await requestNoContent(fetchImpl, withDirectory(baseUrl, `/session/${sessionId}/prompt_async`, options.worktreePath), {
        method: "POST",
        body: JSON.stringify(removeUndefined(input))
      });
    },
    async prompt(sessionId, input, delivery) {
      if (sdk?.prompt) {
        try {
          await sdk.prompt(sessionId, input, delivery);
        } catch (error) {
          if (delivery === "deferred" && isV2SessionPromptUnavailable(error)) {
            await sdk.promptAsync(sessionId, input);
            return;
          }
          throw error;
        }
        return;
      }
      const response = await fetchImpl(withDirectory(baseUrl, `/api/session/${sessionId}/prompt`, options.worktreePath), withJsonHeaders({
        method: "POST",
        body: JSON.stringify(removeUndefined({ prompt: promptAsyncInputToPrompt(input), delivery }))
      }));
      if (response.ok) {
        return;
      }
      if (delivery === "deferred" && (response.status === 404 || response.status === 405)) {
        if (sdk) {
          await sdk.promptAsync(sessionId, input);
        } else {
          await requestNoContent(fetchImpl, withDirectory(baseUrl, `/session/${sessionId}/prompt_async`, options.worktreePath), {
            method: "POST",
            body: JSON.stringify(removeUndefined(input))
          });
        }
        return;
      }
      throw new Error(`OpenCode request failed ${response.status}: ${withDirectory(baseUrl, `/api/session/${sessionId}/prompt`, options.worktreePath)}`);
    },
    async command(sessionId, input) {
      if (sdk?.command) {
        try {
          await sdk.command(sessionId, input);
          return;
        } catch (error) {
          if (!isV2SessionCommandUnavailable(error)) {
            throw error;
          }
        }
      }
      await requestNoContent(fetchImpl, withDirectory(baseUrl, `/api/session/${sessionId}/command`, options.worktreePath), {
        method: "POST",
        body: JSON.stringify(
          removeUndefined({
            command: input.command,
            arguments: input.arguments ?? "",
            agent: input.agent,
            model: formatCommandModel(input.model),
            variant: input.variant,
            parts: input.parts ?? []
          })
        )
      });
    },
    async getSessionMessages(sessionId) {
      return requestJson<OpenCodeSessionMessage[]>(fetchImpl, withDirectory(baseUrl, `/session/${sessionId}/message`, options.worktreePath), {
        method: "GET"
      });
    },
    async getSessionStatus() {
      if (sdk) {
        return sdk.getSessionStatus();
      }
      return requestJson<OpenCodeSessionStatusMap>(fetchImpl, withDirectory(baseUrl, "/session/status", options.worktreePath), {
        method: "GET"
      });
    },
    async listPermissions() {
      return requestJson<OpenCodePermissionRequest[]>(fetchImpl, withDirectory(baseUrl, "/permission", options.worktreePath), {
        method: "GET"
      });
    },
    async listQuestions() {
      return requestJson<OpenCodeQuestionRequest[]>(fetchImpl, withDirectory(baseUrl, "/question", options.worktreePath), {
        method: "GET"
      });
    },
    async respondPermission(_sessionId, permissionId, response) {
      return requestJson<boolean>(
        fetchImpl,
        withDirectory(baseUrl, `/permission/${encodeURIComponent(permissionId)}/reply`, options.worktreePath),
        {
          method: "POST",
          body: JSON.stringify(removeUndefined(response))
        }
      );
    },
    async respondQuestion(_sessionId, questionId, answers) {
      return requestJson<boolean>(
        fetchImpl,
        withDirectory(baseUrl, `/question/${encodeURIComponent(questionId)}/reply`, options.worktreePath),
        {
          method: "POST",
          body: JSON.stringify({ answers })
        }
      );
    },
    async rejectQuestion(_sessionId, questionId) {
      return requestJson<boolean>(fetchImpl, withDirectory(baseUrl, `/question/${encodeURIComponent(questionId)}/reject`, options.worktreePath), {
        method: "POST"
      });
    },
    async abort(sessionId) {
      if (sdk) {
        return sdk.abort(sessionId);
      }
      return requestJson<boolean>(fetchImpl, withDirectory(baseUrl, `/session/${sessionId}/abort`, options.worktreePath), {
        method: "POST"
      });
    },
    async getDiff(sessionId) {
      if (sdk) {
        return sdk.getDiff(sessionId);
      }
      return requestJson<unknown>(fetchImpl, withDirectory(baseUrl, `/session/${sessionId}/diff`, options.worktreePath), {
        method: "GET"
      });
    },
    async dispose() {
      if (sdk) {
        return sdk.dispose();
      }
      return requestJson<boolean>(fetchImpl, withDirectory(baseUrl, "/instance/dispose", options.worktreePath), {
        method: "POST"
      });
    }
  };
}

export async function* subscribeOpenCodeEvents(options: OpenCodeEventSubscribeOptions): AsyncGenerator<OpenCodeGlobalEvent> {
  const fetchImpl = options.fetch ?? fetch;
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const response = await fetchImpl(withDirectory(baseUrl, "/event", options.worktreePath), {
    method: "GET",
    signal: options.signal
  });
  if (!response.ok) {
    throw new Error(`OpenCode event stream failed ${response.status}`);
  }
  if (!response.body) {
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const read = await reader.read();
      if (read.done) {
        break;
      }
      buffer += decoder.decode(read.value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const parsed = parseSseData(frame);
        if (parsed) {
          yield { directory: options.worktreePath, payload: parsed };
        }
      }
    }
    buffer += decoder.decode();
    const parsed = parseSseData(buffer);
    if (parsed) {
      yield { directory: options.worktreePath, payload: parsed };
    }
  } finally {
    reader.releaseLock();
  }
}

export type OpenCodeGlobalEvent = {
  directory: string;
  payload: {
    type?: string;
    properties?: Record<string, unknown>;
  };
};

export type VelaOpenCodeEvent =
  | {
      type: "permission_requested";
      sessionId: string;
      permissionId: string;
      permission: string;
      patterns: string[];
      always: string[];
      metadata: Record<string, unknown>;
    }
  | {
      type: "permission_replied";
      sessionId: string;
      permissionId: string;
    }
  | {
      type: "runtime_event";
      eventType: string;
      sessionId: string;
      payload: Record<string, unknown>;
    }
  | {
      type: "question_requested";
      sessionId: string;
      questionId: string;
      questions: Array<{
        header: string;
        question: string;
        options: Array<{
          label: string;
          description: string;
        }>;
        multiple?: boolean;
        custom?: boolean;
      }>;
      tool?: Record<string, unknown>;
    }
  | {
      type: "question_replied";
      sessionId: string;
      questionId: string;
      answers: string[][];
    }
  | {
      type: "raw_event";
      eventType: string;
      payload: unknown;
    };

export function translateOpenCodeEvent(event: OpenCodeGlobalEvent): VelaOpenCodeEvent {
  const eventType = event.payload.type ?? "unknown";
  const properties = event.payload.properties ?? {};

  if (eventType === "permission.asked") {
    return {
      type: "permission_requested",
      sessionId: requireString(properties.sessionID, "sessionID"),
      permissionId: requireString(properties.id, "id"),
      permission: requireString(properties.permission, "permission"),
      patterns: Array.isArray(properties.patterns) ? properties.patterns.map(String) : [],
      always: Array.isArray(properties.always) ? properties.always.map(String) : [],
      metadata: isRecord(properties.metadata) ? properties.metadata : {}
    };
  }

  if (eventType === "permission.replied") {
    const permissionId = typeof properties.requestID === "string" ? properties.requestID : requireString(properties.id, "id");
    return {
      type: "permission_replied",
      sessionId: requireString(properties.sessionID, "sessionID"),
      permissionId
    };
  }

  if (eventType === "message.part.updated") {
    const part = properties.part;
    if (isRecord(part) && part.type === "tool") {
      const state = isRecord(part.state) ? part.state : {};
      const input = isRecord(state.input) ? state.input : {};
      const status = typeof state.status === "string" ? state.status : "updated";
      return {
        type: "runtime_event",
        eventType: status === "completed" || status === "error" ? `runtime.tool.${status}` : "runtime.tool.updated",
        sessionId: requireString(part.sessionID, "part.sessionID"),
        payload: removeUndefined({
          opencodeEventType: eventType,
          toolCallId: part.callID,
          tool: part.tool,
          title: typeof state.title === "string" ? state.title : titleFromToolInput(input),
          command: input.command,
          filePath: input.filePath,
          input,
          structured: isRecord(state.structured) ? state.structured : undefined,
          content: Array.isArray(state.content) ? state.content : undefined,
          error: state.error,
          status
        })
      };
    }
    if (isRecord(part)) {
      const partType = typeof part.type === "string" ? part.type : "unknown";
      const message = textFromMessagePart(part);
      if (message && (partType === "text" || partType === "assistant")) {
        return {
          type: "runtime_event",
          eventType: "transcript.assistant",
          sessionId: requireString(part.sessionID, "part.sessionID"),
          payload: {
            opencodeEventType: eventType,
            message,
            partType
          }
        };
      }
      if (message && (partType === "thinking" || partType === "reasoning")) {
        return {
          type: "runtime_event",
          eventType: "transcript.thinking",
          sessionId: requireString(part.sessionID, "part.sessionID"),
          payload: {
            opencodeEventType: eventType,
            message,
            partType
          }
        };
      }
    }
  }

  const nextToolEvent = translateSessionNextToolEvent(eventType, properties);
  if (nextToolEvent) {
    return nextToolEvent;
  }

  if (eventType === "question.asked") {
    return {
      type: "question_requested",
      sessionId: requireString(properties.sessionID, "sessionID"),
      questionId: requireString(properties.id, "id"),
      questions: parseQuestionRequests(properties.questions),
      tool: isRecord(properties.tool) ? properties.tool : undefined
    };
  }

  if (eventType === "question.replied") {
    const questionId = typeof properties.requestID === "string" ? properties.requestID : requireString(properties.id, "id");
    return {
      type: "question_replied",
      sessionId: requireString(properties.sessionID, "sessionID"),
      questionId,
      answers: parseQuestionAnswers(properties.answers)
    };
  }

  if (eventType === "session.status") {
    const status = isRecord(properties.status) ? properties.status.type : undefined;
    return {
      type: "runtime_event",
      eventType: "runtime.session.status",
      sessionId: requireString(properties.sessionID, "sessionID"),
      payload: {
        status
      }
    };
  }

  if (eventType === "session.error") {
    const error = properties.error;
    const errorRecord = isRecord(error) ? error : undefined;
    return {
      type: "runtime_event",
      eventType: "runtime.session.error",
      sessionId: requireString(properties.sessionID, "sessionID"),
      payload: removeUndefined({
        message: typeof error === "string" ? error : typeof errorRecord?.message === "string" ? errorRecord.message : undefined,
        code: typeof errorRecord?.code === "string" ? errorRecord.code : undefined,
        type: typeof errorRecord?.type === "string" ? errorRecord.type : undefined
      })
    };
  }

  return { type: "raw_event", eventType, payload: event.payload };
}

function translateSessionNextToolEvent(eventType: string, properties: Record<string, unknown>): VelaOpenCodeEvent | undefined {
  if (!eventType.startsWith("session.next.tool.")) {
    return undefined;
  }

  const sessionId = requireString(properties.sessionID, "sessionID");
  const input = isRecord(properties.input) ? properties.input : undefined;
  const basePayload = removeUndefined({
    opencodeEventType: eventType,
    toolCallId: properties.callID,
    tool: properties.name,
    provider: properties.provider,
    title: titleFromToolInput(input),
    command: input?.command,
    filePath: input?.filePath,
    input,
    structured: isRecord(properties.structured) ? properties.structured : undefined,
    content: Array.isArray(properties.content) ? properties.content : undefined,
    error: properties.error
  });

  if (eventType === "session.next.tool.called") {
    return {
      type: "runtime_event",
      eventType: "runtime.tool.called",
      sessionId,
      payload: removeUndefined({ ...basePayload, status: "running" })
    };
  }

  if (eventType === "session.next.tool.success") {
    return {
      type: "runtime_event",
      eventType: "runtime.tool.completed",
      sessionId,
      payload: removeUndefined({ ...basePayload, status: "completed" })
    };
  }

  if (eventType === "session.next.tool.failed") {
    return {
      type: "runtime_event",
      eventType: "runtime.tool.error",
      sessionId,
      payload: removeUndefined({ ...basePayload, status: "error" })
    };
  }

  if (eventType === "session.next.tool.progress") {
    return {
      type: "runtime_event",
      eventType: "runtime.tool.progress",
      sessionId,
      payload: removeUndefined({ ...basePayload, status: "running" })
    };
  }

  if (eventType === "session.next.tool.input.started") {
    return {
      type: "runtime_event",
      eventType: "runtime.tool.input_started",
      sessionId,
      payload: removeUndefined({ ...basePayload, status: "pending" })
    };
  }

  if (eventType === "session.next.tool.input.delta") {
    return {
      type: "runtime_event",
      eventType: "runtime.tool.input_delta",
      sessionId,
      payload: removeUndefined({ ...basePayload, inputDelta: properties.delta, status: "pending" })
    };
  }

  if (eventType === "session.next.tool.input.ended") {
    return {
      type: "runtime_event",
      eventType: "runtime.tool.input_ended",
      sessionId,
      payload: removeUndefined({ ...basePayload, status: "pending" })
    };
  }

  return undefined;
}

function titleFromToolInput(input: Record<string, unknown> | undefined): string | undefined {
  if (!input) {
    return undefined;
  }
  for (const key of ["command", "filePath", "path", "pattern"]) {
    const value = input[key];
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  const entries = Object.entries(input);
  return entries.length > 0 ? JSON.stringify(Object.fromEntries(entries.slice(0, 3))) : undefined;
}

function textFromMessagePart(part: Record<string, unknown>): string | undefined {
  for (const key of ["text", "message", "content", "delta"]) {
    const value = part[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }
  return undefined;
}


export type TaskScopedOpenCodeServerOptions = {
  opencodeBin: string;
  hostname: string;
  port: number;
  worktreePath: string;
  env?: NodeJS.ProcessEnv;
  spawn?: SpawnLike;
};

export type TaskScopedOpenCodeServer = {
  url: string;
  close(): Promise<void>;
};

type SpawnedProcess = {
  pid?: number;
  kill(signal?: NodeJS.Signals): boolean | void;
};

type SpawnLike = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; stdio: ["ignore", "pipe", "pipe"] }
) => SpawnedProcess;

export function createTaskScopedOpenCodeServer(options: TaskScopedOpenCodeServerOptions): TaskScopedOpenCodeServer {
  const spawnImpl = options.spawn ?? nodeSpawn;
  const child = spawnImpl(
    options.opencodeBin,
    ["serve", "--hostname", options.hostname, "--port", String(options.port)],
    {
      cwd: options.worktreePath,
      env: options.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"]
    }
  );

  return {
    url: `http://${options.hostname}:${options.port}`,
    async close() {
      child.kill("SIGTERM");
    }
  };
}

function withDirectory(baseUrl: string, path: string, directory: string): string {
  const url = new URL(path, `${baseUrl}/`);
  url.searchParams.set("directory", directory);
  return url.toString();
}

function isV2SessionPromptUnavailable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("ServiceUnavailableError") && message.includes("v2.session.prompt");
}

function isV2SessionCommandUnavailable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    (message.includes("ServiceUnavailableError") && message.includes("v2.session.command")) ||
    message.includes("command is not a function")
  );
}

function parseSseData(frame: string): OpenCodeGlobalEvent["payload"] | undefined {
  const data = frame
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trimStart())
    .join("\n");
  if (!data) {
    return undefined;
  }
  const parsed = JSON.parse(data) as unknown;
  if (!isRecord(parsed)) {
    return undefined;
  }
  const type = typeof parsed.type === "string" ? parsed.type : undefined;
  const properties = isRecord(parsed.properties) ? parsed.properties : {};
  return { type, properties };
}

async function requestJson<T>(fetchImpl: FetchLike, url: string, init: RequestInit): Promise<T> {
  const response = await fetchImpl(url, withJsonHeaders(init));
  if (!response.ok) {
    throw new Error(`OpenCode request failed ${response.status}: ${url}`);
  }
  return (await response.json()) as T;
}

function sdkData<T>(result: unknown): T {
  if (!isRecord(result)) {
    return result as T;
  }
  const response = result as SdkResult<T>;
  if (response.error !== undefined) {
    throw new Error(`OpenCode SDK request failed: ${formatSdkError(response.error)}`);
  }
  return response.data as T;
}

function promptAsyncInputToPrompt(input: PromptAsyncInput): { text: string } {
  return {
    text: input.parts
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .filter((text) => text.length > 0)
      .join("\n")
  };
}

function formatCommandModel(model: string | OpenCodePromptModelRef | OpenCodeSessionModelRef | undefined): string | undefined {
  if (!model) {
    return undefined;
  }
  if (typeof model === "string") {
    return model;
  }
  return `${model.providerID}/${"modelID" in model ? model.modelID : model.id}`;
}

function formatSdkError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  return JSON.stringify(error);
}

function parseQuestionRequests(value: unknown): Array<{
  header: string;
  question: string;
  options: Array<{
    label: string;
    description: string;
    recommended?: boolean;
  }>;
  multiple?: boolean;
  custom?: boolean;
}> {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(isRecord).map((item) =>
    removeUndefined({
      header: typeof item.header === "string" ? item.header : "",
      question: typeof item.question === "string" ? item.question : "",
      options: Array.isArray(item.options)
        ? item.options.filter(isRecord).map((option) => ({
            label: typeof option.label === "string" ? option.label : "",
            description: typeof option.description === "string" ? option.description : "",
            recommended:
              typeof option.recommended === "boolean"
                ? option.recommended
                : typeof option.default === "boolean"
                  ? option.default
                  : typeof option.selected === "boolean"
                    ? option.selected
                    : undefined
          }))
        : [],
      multiple: typeof item.multiple === "boolean" ? item.multiple : undefined,
      custom: typeof item.custom === "boolean" ? item.custom : undefined
    })
  );
}

function parseQuestionAnswers(value: unknown): string[][] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter(Array.isArray)
    .map((answers) => answers.filter((answer): answer is string => typeof answer === "string"));
}

async function requestNoContent(fetchImpl: FetchLike, url: string, init: RequestInit): Promise<void> {
  const response = await fetchImpl(url, withJsonHeaders(init));
  if (!response.ok) {
    throw new Error(`OpenCode request failed ${response.status}: ${url}`);
  }
}

function withJsonHeaders(init: RequestInit): RequestInit {
  return {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init.headers ?? {})
    }
  };
}

function removeUndefined<T extends Record<string, unknown>>(input: T): T {
  return Object.fromEntries(Object.entries(input).filter((entry) => entry[1] !== undefined)) as T;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`OpenCode event missing string field: ${field}`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

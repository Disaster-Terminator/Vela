export const modelAdapterPackageName = "@vela/model-adapter";

export type ChatRole = "system" | "user" | "assistant";

export type ChatMessage = {
  role: ChatRole;
  content: string;
};

export type ArkChatClientOptions = {
  apiKey: string;
  model: string;
  baseUrl: string;
  fetch?: FetchLike;
};

export type ArkChatCompleteInput = {
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
};

export type ModelUsage = {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
};

export type ArkChatCompleteResult = {
  id?: string;
  model?: string;
  content: string;
  reasoningContent?: string;
  finishReason?: string;
  usage?: ModelUsage;
};

export type ArkClientMetadata = {
  provider: "volcengine-ark";
  model: string;
  baseUrl: string;
};

export type ArkChatClient = {
  complete(input: ArkChatCompleteInput): Promise<ArkChatCompleteResult>;
  metadata(): ArkClientMetadata;
};

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

type ArkChatResponse = {
  id?: string;
  model?: string;
  choices?: Array<{
    message?: {
      content?: unknown;
      reasoning_content?: unknown;
    };
    finish_reason?: string;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: {
    message?: string;
    type?: string;
  };
};

export function createArkChatClient(options: ArkChatClientOptions): ArkChatClient {
  if (!options.apiKey) {
    throw new Error("ARK_API_KEY is required");
  }
  if (!options.model) {
    throw new Error("ARK_MODEL is required");
  }
  if (!options.baseUrl) {
    throw new Error("ARK_BASE_URL is required");
  }

  const fetchImpl = options.fetch ?? fetch;
  const baseUrl = options.baseUrl.replace(/\/+$/, "");

  return {
    async complete(input) {
      const response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: "POST",
        signal: input.signal,
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          "content-type": "application/json"
        },
        body: JSON.stringify(
          removeUndefined({
            model: options.model,
            messages: input.messages,
            temperature: input.temperature,
            max_tokens: input.maxTokens
          })
        )
      });

      const body = (await response.json().catch(() => ({}))) as ArkChatResponse;
      if (!response.ok) {
        throw new Error(`Ark chat completion failed ${response.status}: ${body.error?.message ?? response.statusText}`);
      }

      return parseArkChatResponse(body);
    },
    metadata() {
      return {
        provider: "volcengine-ark",
        model: options.model,
        baseUrl
      };
    }
  };
}

export function createArkChatClientFromEnv(env: NodeJS.ProcessEnv = process.env): ArkChatClient {
  return createArkChatClient({
    apiKey: env.ARK_API_KEY ?? "",
    model: env.ARK_MODEL ?? "ep-20260514110933-mzh58",
    baseUrl: env.ARK_BASE_URL ?? "https://ark.cn-beijing.volces.com/api/v3"
  });
}

function parseArkChatResponse(body: ArkChatResponse): ArkChatCompleteResult {
  const choice = body.choices?.[0];
  const message = choice?.message;
  const content = typeof message?.content === "string" ? message.content : undefined;
  const reasoningContent =
    typeof message?.reasoning_content === "string" && message.reasoning_content.length > 0
      ? message.reasoning_content
      : undefined;
  const returnedContent = content && content.length > 0 ? content : reasoningContent;

  if (!returnedContent) {
    throw new Error("Ark chat completion returned no content or reasoning_content");
  }

  return {
    id: body.id,
    model: body.model,
    content: returnedContent,
    reasoningContent,
    finishReason: choice?.finish_reason,
    usage: body.usage
      ? {
          promptTokens: body.usage.prompt_tokens,
          completionTokens: body.usage.completion_tokens,
          totalTokens: body.usage.total_tokens
        }
      : undefined
  };
}

function removeUndefined<T extends Record<string, unknown>>(input: T): T {
  return Object.fromEntries(Object.entries(input).filter((entry) => entry[1] !== undefined)) as T;
}

import { describe, expect, it } from "vitest";
import { createArkChatClient, createArkChatClientFromEnv } from "../src/index.js";

describe("Ark chat client", () => {
  it("sends OpenAI-compatible chat completions to the configured Ark endpoint", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const client = createArkChatClient({
      apiKey: "test-key",
      model: "ep-test",
      baseUrl: "https://ark.example.com/api/v3",
      fetch: async (url, init) => {
        requests.push({ url, init });
        return jsonResponse({
          id: "chatcmpl-test",
          model: "ep-test",
          choices: [{ message: { role: "assistant", content: "你好，我是 Vela。" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 3, completion_tokens: 5, total_tokens: 8 }
        });
      }
    });

    const result = await client.complete({
      messages: [{ role: "user", content: "介绍你自己" }],
      temperature: 0
    });

    expect(requests[0]?.url).toBe("https://ark.example.com/api/v3/chat/completions");
    expect(requests[0]?.init?.headers).toMatchObject({
      authorization: "Bearer test-key",
      "content-type": "application/json"
    });
    expect(JSON.parse(String(requests[0]?.init?.body))).toMatchObject({
      model: "ep-test",
      messages: [{ role: "user", content: "介绍你自己" }],
      temperature: 0
    });
    expect(result).toEqual({
      id: "chatcmpl-test",
      model: "ep-test",
      content: "你好，我是 Vela。",
      reasoningContent: undefined,
      finishReason: "stop",
      usage: { promptTokens: 3, completionTokens: 5, totalTokens: 8 }
    });
  });

  it("uses reasoning_content as the returned content fallback when provider content is omitted", async () => {
    const client = createArkChatClient({
      apiKey: "test-key",
      model: "ep-test",
      baseUrl: "https://ark.example.com/api/v3/",
      fetch: async () =>
        jsonResponse({
          choices: [
            {
              message: { role: "assistant", reasoning_content: "先理解需求，再给出澄清问题。" },
              finish_reason: "stop"
            }
          ]
        })
    });

    const result = await client.complete({ messages: [{ role: "user", content: "澄清需求" }] });

    expect(result.content).toBe("先理解需求，再给出澄清问题。");
    expect(result.reasoningContent).toBe("先理解需求，再给出澄清问题。");
  });

  it("builds from env without leaking the API key in client metadata", () => {
    const client = createArkChatClientFromEnv({
      ARK_API_KEY: "secret-key",
      ARK_MODEL: "ep-test",
      ARK_BASE_URL: "https://ark.example.com/api/v3"
    });

    expect(client.metadata()).toEqual({
      provider: "volcengine-ark",
      model: "ep-test",
      baseUrl: "https://ark.example.com/api/v3"
    });
    expect(JSON.stringify(client.metadata())).not.toContain("secret-key");
  });

});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

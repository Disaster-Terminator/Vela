import { createArkChatClientFromEnv } from "../dist/index.js";

const required = ["ARK_API_KEY"];
const missing = required.filter((name) => !process.env[name]);

if (missing.length > 0) {
  console.error(`Missing required env: ${missing.join(", ")}`);
  process.exit(2);
}

const client = createArkChatClientFromEnv(process.env);
const started = Date.now();
const result = await client.complete({
  messages: [{ role: "user", content: "你好，请用一句话介绍你自己" }],
  temperature: 0
});

console.log(
  JSON.stringify(
    {
      ok: true,
      provider: client.metadata().provider,
      model: client.metadata().model,
      baseUrl: client.metadata().baseUrl,
      durationMs: Date.now() - started,
      contentLength: result.content.length,
      reasoningContentLength: result.reasoningContent?.length ?? 0,
      finishReason: result.finishReason,
      usage: result.usage
    },
    null,
    2
  )
);

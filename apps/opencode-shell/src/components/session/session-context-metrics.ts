import type { AssistantMessage, Message } from "@opencode-ai/sdk/v2/client"

type Provider = {
  id: string
  name?: string
  models: Record<string, Model | undefined>
}

type Model = {
  name?: string
  limit: {
    context: number
  }
}

type Context = {
  message: AssistantMessage
  provider?: Provider
  model?: Model
  providerLabel: string
  modelLabel: string
  limit: number | undefined
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
  total: number
  usage: number | null
}

type Metrics = {
  totalCost: number
  context: Context | undefined
  latency: {
    latestMs: number | undefined
    averageMs: number | undefined
    completedTurns: number
  }
}

const tokenTotal = (msg: AssistantMessage) => {
  return msg.tokens.input + msg.tokens.output + msg.tokens.reasoning + msg.tokens.cache.read + msg.tokens.cache.write
}

const lastAssistantWithTokens = (messages: Message[]) => {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (msg.role !== "assistant") continue
    if (tokenTotal(msg) <= 0) continue
    return msg
  }
}

const responseLatencies = (messages: Message[]) => {
  const users = new Map<string, number>()
  for (const msg of messages) {
    if (msg.role !== "user") continue
    users.set(msg.id, msg.time.created)
  }

  const byUser = new Map<string, { completed: number; duration: number }>()
  for (const msg of messages) {
    if (msg.role !== "assistant") continue

    const parentID = msg.parentID
    const started = parentID ? users.get(parentID) : undefined
    const completed = msg.time.completed
    if (started === undefined || typeof completed !== "number") continue
    if (completed < started) continue

    const previous = byUser.get(parentID)
    if (previous && previous.completed >= completed) continue
    byUser.set(parentID, { completed, duration: completed - started })
  }

  const completed = Array.from(byUser.values()).sort((left, right) => left.completed - right.completed)
  const total = completed.reduce((sum, item) => sum + item.duration, 0)
  const latest = completed.at(-1)

  return {
    latestMs: latest?.duration,
    averageMs: completed.length ? Math.round(total / completed.length) : undefined,
    completedTurns: completed.length,
  }
}

const build = (messages: Message[] = [], providers: Provider[] = []): Metrics => {
  const totalCost = messages.reduce((sum, msg) => sum + (msg.role === "assistant" ? msg.cost : 0), 0)
  const latency = responseLatencies(messages)
  const message = lastAssistantWithTokens(messages)
  if (!message) return { totalCost, context: undefined, latency }

  const provider = providers.find((item) => item.id === message.providerID)
  const model = provider?.models[message.modelID]
  const limit = model?.limit.context
  const total = tokenTotal(message)

  return {
    totalCost,
    latency,
    context: {
      message,
      provider,
      model,
      providerLabel: provider?.name ?? message.providerID,
      modelLabel: model?.name ?? message.modelID,
      limit,
      input: message.tokens.input,
      output: message.tokens.output,
      reasoning: message.tokens.reasoning,
      cacheRead: message.tokens.cache.read,
      cacheWrite: message.tokens.cache.write,
      total,
      usage: limit ? Math.round((total / limit) * 100) : null,
    },
  }
}

export function getSessionContextMetrics(messages: Message[] = [], providers: Provider[] = []) {
  return build(messages, providers)
}

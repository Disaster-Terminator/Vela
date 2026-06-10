import { createEffect, createMemo, For, on, onCleanup, Show, type JSX } from "solid-js"
import { findLast } from "@opencode-ai/core/util/array"
import { Icon } from "@opencode-ai/ui/icon"
import { Markdown } from "@opencode-ai/ui/markdown"
import { ProgressCircle } from "@opencode-ai/ui/progress-circle"
import { ScrollView } from "@opencode-ai/ui/scroll-view"
import type { Message, UserMessage } from "@opencode-ai/sdk/v2/client"

import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { useProviders } from "@/hooks/use-providers"
import { useSessionLayout } from "@/pages/session/session-layout"
import { same } from "@/utils/same"
import { estimateSessionContextBreakdown, type SessionContextBreakdownKey } from "./session-context-breakdown"
import { createSessionContextFormatter } from "./session-context-format"
import { getSessionContextMetrics } from "./session-context-metrics"

const BREAKDOWN_COLOR: Record<SessionContextBreakdownKey, string> = {
  system: "var(--syntax-info)",
  user: "var(--syntax-success)",
  assistant: "var(--syntax-property)",
  tool: "var(--syntax-warning)",
  other: "var(--syntax-comment)",
}

const TOKEN_COLOR = {
  input: "var(--syntax-success)",
  output: "var(--syntax-property)",
  reasoning: "var(--syntax-warning)",
  cache: "var(--syntax-info)",
} as const

type ContextIconName = Parameters<typeof Icon>[0]["name"]

const emptyMessages: Message[] = []
const emptyUserMessages: UserMessage[] = []

function StatCard(props: {
  icon: Parameters<typeof Icon>[0]["name"]
  label: string
  value: JSX.Element
  accent?: "default" | "warm" | "cool"
}) {
  const tone =
    props.accent === "warm"
      ? "border-border-base bg-background-stronger"
      : props.accent === "cool"
        ? "border-border-base bg-background-stronger"
        : "border-border-base bg-surface-base"

  return (
    <div class={`rounded-xl border p-4 flex flex-col gap-3 ${tone}`}>
      <div class="flex items-center gap-2 text-text-weak">
        <div class="size-7 rounded-lg bg-background-stronger flex items-center justify-center">
          <Icon name={props.icon} size="small" class="text-icon-base" />
        </div>
        <div class="text-12-regular">{props.label}</div>
      </div>
      <div class="text-16-medium text-text-strong break-words">{props.value}</div>
    </div>
  )
}

function MetricRow(props: {
  icon: Parameters<typeof Icon>[0]["name"]
  label: string
  value: JSX.Element
  accentClass?: string
}) {
  return (
    <div class="rounded-xl border border-border-base bg-surface-base px-4 py-3 flex items-center justify-between gap-3">
      <div class="flex items-center gap-3 min-w-0">
        <div class="size-8 rounded-lg bg-background-stronger flex items-center justify-center shrink-0">
          <Icon name={props.icon} size="small" class={props.accentClass ?? "text-icon-base"} />
        </div>
        <div class="min-w-0">
          <div class="text-11-regular text-text-weak">{props.label}</div>
          <div class="text-14-medium text-text-strong truncate">{props.value}</div>
        </div>
      </div>
    </div>
  )
}

export function SessionContextTab() {
  const sync = useSync()
  const language = useLanguage()
  const providers = useProviders()
  const { params, view } = useSessionLayout()

  const info = createMemo(() => (params.id ? sync.session.get(params.id) : undefined))

  const messages = createMemo(
    () => {
      const id = params.id
      if (!id) return emptyMessages
      return (sync.data.message[id] ?? []) as Message[]
    },
    emptyMessages,
    { equals: same },
  )

  const userMessages = createMemo(
    () => messages().filter((m) => m.role === "user") as UserMessage[],
    emptyUserMessages,
    { equals: same },
  )

  const visibleUserMessages = createMemo(
    () => {
      const revert = info()?.revert?.messageID
      if (!revert) return userMessages()
      return userMessages().filter((m) => m.id < revert)
    },
    emptyUserMessages,
    { equals: same },
  )

  const metrics = createMemo(() => getSessionContextMetrics(messages(), [...providers.all().values()]))
  const ctx = createMemo(() => metrics().context)
  const formatter = createMemo(() => createSessionContextFormatter(language.intl()))
  const usd = createMemo(
    () =>
      new Intl.NumberFormat(language.intl(), {
        style: "currency",
        currency: "USD",
      }),
  )

  const counts = createMemo(() => {
    const all = messages()
    const user = all.reduce((count, x) => count + (x.role === "user" ? 1 : 0), 0)
    const assistant = all.reduce((count, x) => count + (x.role === "assistant" ? 1 : 0), 0)
    return {
      all: all.length,
      user,
      assistant,
    }
  })

  const systemPrompt = createMemo(() => {
    const msg = findLast(visibleUserMessages(), (m) => !!m.system)
    const system = msg?.system
    if (!system) return
    const trimmed = system.trim()
    if (!trimmed) return
    return trimmed
  })

  const breakdown = createMemo(
    on(
      () => [ctx()?.message.id, ctx()?.input, messages().length, systemPrompt()],
      () => {
        const c = ctx()
        if (!c?.input) return []
        return estimateSessionContextBreakdown({
          messages: messages(),
          parts: sync.data.part,
          input: c.input,
          systemPrompt: systemPrompt(),
        })
      },
    ),
  )

  const tokenBreakdown = createMemo(() => {
    const context = ctx()
    if (!context) return []

    const values = [
      { key: "input", label: language.t("context.stats.inputTokens"), value: context.input, color: TOKEN_COLOR.input },
      { key: "output", label: language.t("context.stats.outputTokens"), value: context.output, color: TOKEN_COLOR.output },
      {
        key: "reasoning",
        label: language.t("context.stats.reasoningTokens"),
        value: context.reasoning,
        color: TOKEN_COLOR.reasoning,
      },
      {
        key: "cache",
        label: language.t("context.stats.cacheTokens"),
        value: context.cacheRead + context.cacheWrite,
        color: TOKEN_COLOR.cache,
      },
    ].filter((item) => item.value > 0)

    const total = values.reduce((sum, item) => sum + item.value, 0)
    if (!total) return []
    return values.map((item) => ({
      ...item,
      percent: Math.round((item.value / total) * 1000) / 10,
      width: (item.value / total) * 100,
    }))
  })

  const overviewStats = createMemo(
    (): Array<{ icon: ContextIconName; label: string; value: JSX.Element; accent?: "default" | "warm" | "cool" }> => [
      { icon: "prompt", label: language.t("context.stats.session"), value: info()?.title ?? params.id ?? "—", accent: "cool" as const },
      {
        icon: "providers",
        label: language.t("context.stats.provider"),
        value: ctx()?.providerLabel ?? "—",
      },
      {
        icon: "models",
        label: language.t("context.stats.model"),
        value: ctx()?.modelLabel ?? "—",
      },
      {
        icon: "shield",
        label: language.t("context.stats.limit"),
        value: formatter().number(ctx()?.limit),
      },
      {
        icon: "bubble-5",
        label: language.t("context.stats.messages"),
        value: counts().all.toLocaleString(language.intl()),
      },
      {
        icon: "status-active",
        label: language.t("context.stats.latestLatency"),
        value: formatter().duration(metrics().latency.latestMs),
        accent: "warm" as const,
      },
    ],
  )

  const detailStats = createMemo(
    (): Array<{ icon: ContextIconName; label: string; value: JSX.Element; accentClass?: string }> => [
      {
        icon: "models",
        label: language.t("context.stats.totalTokens"),
        value: formatter().number(ctx()?.total),
        accentClass: "text-icon-info-base",
      },
      {
        icon: "arrow-up",
        label: language.t("context.stats.inputTokens"),
        value: formatter().number(ctx()?.input),
        accentClass: "text-icon-success-base",
      },
      {
        icon: "comment",
        label: language.t("context.stats.outputTokens"),
        value: formatter().number(ctx()?.output),
        accentClass: "text-icon-interactive-base",
      },
      {
        icon: "brain",
        label: language.t("context.stats.reasoningTokens"),
        value: formatter().number(ctx()?.reasoning),
        accentClass: "text-icon-warning-base",
      },
      {
        icon: "server",
        label: language.t("context.stats.cacheTokens"),
        value: `${formatter().number(ctx()?.cacheRead)} / ${formatter().number(ctx()?.cacheWrite)}`,
        accentClass: "text-icon-info-base",
      },
      {
        icon: "providers",
        label: language.t("context.stats.totalCost"),
        value: usd().format(metrics().totalCost),
      },
    ],
  )

  let scroll: HTMLDivElement | undefined
  let frame: number | undefined
  let pending: { x: number; y: number } | undefined

  const restoreScroll = () => {
    const el = scroll
    if (!el) return

    const s = view().scroll("context")
    if (!s) return

    if (el.scrollTop !== s.y) el.scrollTop = s.y
    if (el.scrollLeft !== s.x) el.scrollLeft = s.x
  }

  const handleScroll = (event: Event & { currentTarget: HTMLDivElement }) => {
    pending = {
      x: event.currentTarget.scrollLeft,
      y: event.currentTarget.scrollTop,
    }
    if (frame !== undefined) return

    frame = requestAnimationFrame(() => {
      frame = undefined

      const next = pending
      pending = undefined
      if (!next) return

      view().setScroll("context", next)
    })
  }

  createEffect(
    on(
      () => messages().length,
      () => {
        requestAnimationFrame(restoreScroll)
      },
      { defer: true },
    ),
  )

  onCleanup(() => {
    if (frame === undefined) return
    cancelAnimationFrame(frame)
  })

  const breakdownLabel = (key: SessionContextBreakdownKey) => {
    if (key === "system") return language.t("context.breakdown.system")
    if (key === "user") return language.t("context.breakdown.user")
    if (key === "assistant") return language.t("context.breakdown.assistant")
    if (key === "tool") return language.t("context.breakdown.tool")
    return language.t("context.breakdown.other")
  }

  return (
    <ScrollView
      class="@container h-full"
      viewportRef={(el) => {
        scroll = el
        restoreScroll()
      }}
      onScroll={handleScroll}
    >
      <div class="px-6 pt-4 pb-10 flex flex-col gap-6">
        <div class="rounded-2xl border border-border-base bg-background-base p-4 flex flex-col gap-5">
          <div class="flex items-start justify-between gap-4">
            <div class="flex items-center gap-3 min-w-0">
              <div class="size-11 rounded-2xl bg-background-stronger flex items-center justify-center shrink-0">
                <Icon name="models" class="text-icon-info-base" />
              </div>
              <div class="min-w-0">
                <div class="text-12-regular text-text-weak">{language.t("session.tab.context")}</div>
                <div class="text-16-medium text-text-strong truncate">{ctx()?.modelLabel ?? "—"}</div>
                <div class="text-12-regular text-text-weak truncate">{ctx()?.providerLabel ?? "—"}</div>
              </div>
            </div>
            <div class="rounded-full border border-border-base bg-surface-base px-3 py-1.5 text-12-medium text-text-weak shrink-0">
              {language.t("context.stats.usage")} {formatter().percent(ctx()?.usage)}
            </div>
          </div>

          <div class="grid grid-cols-1 @[36rem]:grid-cols-2 @[52rem]:grid-cols-3 gap-3">
            <For each={overviewStats()}>
              {(stat) => <StatCard icon={stat.icon} label={stat.label} value={stat.value} accent={stat.accent} />}
            </For>
          </div>
        </div>

        <div class="grid grid-cols-1 @[48rem]:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] gap-4">
          <div class="rounded-2xl border border-border-base bg-background-base p-5 flex flex-col items-center justify-center gap-4">
            <div class="relative flex items-center justify-center">
              <ProgressCircle size={120} strokeWidth={7} percentage={ctx()?.usage ?? 0} />
              <div class="absolute inset-0 flex flex-col items-center justify-center">
                <div class="text-28-medium text-text-strong">{ctx()?.usage ?? 0}%</div>
                <div class="text-11-regular text-text-weak">{language.t("context.stats.usage")}</div>
              </div>
            </div>
            <div class="w-full rounded-xl border border-border-base bg-surface-base px-4 py-3">
              <div class="text-11-regular text-text-weak">{language.t("context.stats.totalTokens")}</div>
              <div class="mt-1 text-18-medium text-text-strong">{formatter().number(ctx()?.total)}</div>
            </div>
          </div>

          <div class="rounded-2xl border border-border-base bg-background-base p-4 flex flex-col gap-3">
            <div class="flex items-center gap-2">
              <Icon name="status" size="small" class="text-icon-base" />
              <div class="text-12-medium text-text-strong">上下文仪表</div>
            </div>
            <div class="grid grid-cols-1 @[36rem]:grid-cols-2 gap-3">
              <For each={detailStats()}>
                {(stat) => (
                  <MetricRow
                    icon={stat.icon}
                    label={stat.label}
                    value={stat.value}
                    accentClass={stat.accentClass}
                  />
                )}
              </For>
            </div>
          </div>
        </div>

        <Show when={tokenBreakdown().length > 0}>
          <div class="rounded-2xl border border-border-base bg-background-base p-4 flex flex-col gap-3">
            <div class="flex items-center gap-2">
              <Icon name="review" size="small" class="text-icon-base" />
              <div class="text-12-medium text-text-strong">Token 构成</div>
            </div>
            <div class="h-3 w-full rounded-full bg-background-stronger overflow-hidden flex">
              <For each={tokenBreakdown()}>
                {(segment) => (
                  <div
                    class="h-full"
                    style={{
                      width: `${segment.width}%`,
                      "background-color": segment.color,
                    }}
                  />
                )}
              </For>
            </div>
            <div class="grid grid-cols-1 @[40rem]:grid-cols-2 gap-2">
              <For each={tokenBreakdown()}>
                {(segment) => (
                  <div class="rounded-xl border border-border-base bg-surface-base px-3 py-2 flex items-center justify-between gap-3">
                    <div class="flex items-center gap-2 min-w-0">
                      <div class="size-2.5 rounded-full shrink-0" style={{ "background-color": segment.color }} />
                      <div class="text-12-regular text-text-weak truncate">{segment.label}</div>
                    </div>
                    <div class="text-12-medium text-text-strong shrink-0">
                      {formatter().number(segment.value)} · {segment.percent.toLocaleString(language.intl())}%
                    </div>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show when={breakdown().length > 0}>
          <div class="rounded-2xl border border-border-base bg-background-base p-4 flex flex-col gap-3">
            <div class="flex items-center gap-2">
              <Icon name="bullet-list" size="small" class="text-icon-base" />
              <div class="text-12-medium text-text-strong">{language.t("context.breakdown.title")}</div>
            </div>
            <div class="h-3 w-full rounded-full bg-background-stronger overflow-hidden flex">
              <For each={breakdown()}>
                {(segment) => (
                  <div
                    class="h-full"
                    style={{
                      width: `${segment.width}%`,
                      "background-color": BREAKDOWN_COLOR[segment.key],
                    }}
                  />
                )}
              </For>
            </div>
            <div class="flex flex-wrap gap-2">
              <For each={breakdown()}>
                {(segment) => (
                  <div class="rounded-full border border-border-base bg-surface-base px-3 py-1.5 flex items-center gap-2 text-12-regular text-text-weak">
                    <div class="size-2 rounded-full" style={{ "background-color": BREAKDOWN_COLOR[segment.key] }} />
                    <div>{breakdownLabel(segment.key)}</div>
                    <div class="text-text-strong">{segment.percent.toLocaleString(language.intl())}%</div>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>

        <div class="rounded-2xl border border-border-base bg-background-base p-4 flex flex-col gap-3">
          <div class="flex items-center gap-2">
            <Icon name="task" size="small" class="text-icon-base" />
            <div class="text-12-medium text-text-strong">会话概况</div>
          </div>
          <div class="grid grid-cols-1 @[34rem]:grid-cols-2 gap-3">
            <MetricRow icon="bubble-5" label={language.t("context.stats.messages")} value={counts().all.toLocaleString(language.intl())} />
            <MetricRow icon="comment" label={language.t("context.stats.userMessages")} value={counts().user.toLocaleString(language.intl())} />
            <MetricRow
              icon="brain"
              label={language.t("context.stats.assistantMessages")}
              value={counts().assistant.toLocaleString(language.intl())}
            />
            <MetricRow icon="task" label={language.t("context.stats.sessionCreated")} value={formatter().time(info()?.time.created)} />
            <MetricRow
              icon="status-active"
              label={language.t("context.stats.averageLatency")}
              value={formatter().duration(metrics().latency.averageMs)}
            />
            <MetricRow
              icon="review"
              label={language.t("context.stats.completedTurns")}
              value={metrics().latency.completedTurns.toLocaleString(language.intl())}
            />
            <MetricRow
              icon="status-active"
              label={language.t("context.stats.lastActivity")}
              value={formatter().time(ctx()?.message.time.created)}
            />
          </div>
        </div>

        <Show when={systemPrompt()}>
          {(prompt) => (
            <div class="rounded-2xl border border-border-base bg-background-base p-4 flex flex-col gap-3">
              <div class="flex items-center gap-2">
                <Icon name="console" size="small" class="text-icon-base" />
                <div class="text-12-medium text-text-strong">{language.t("context.systemPrompt.title")}</div>
              </div>
              <div class="rounded-xl border border-border-base bg-surface-base px-4 py-3">
                <Markdown text={prompt()} class="text-12-regular" />
              </div>
            </div>
          )}
        </Show>
      </div>
    </ScrollView>
  )
}

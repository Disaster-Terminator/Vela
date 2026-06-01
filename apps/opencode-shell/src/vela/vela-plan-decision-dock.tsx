import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js"
import { executeVelaPlan, fetchVelaPlanDecision, reviseVelaPlan, type VelaPlanDecision } from "./vela-api"

export function VelaPlanDecisionDock(props: {
  taskId?: string
  apiUrl?: string
  refreshKey?: unknown
  onExecuted?: () => void
  onRefine?: () => void
}) {
  const source = createMemo(() => {
    if (!props.taskId || !props.apiUrl) return
    return { taskId: props.taskId, apiUrl: props.apiUrl, refreshKey: props.refreshKey }
  })
  const [decision, setDecision] = createSignal<VelaPlanDecision>()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  let requestSeq = 0

  const canExecute = createMemo(() => Boolean(decision()?.canExecutePlan))
  const blockedReason = createMemo(() => decision()?.blockedReason)
  const shouldShowDock = createMemo(() => canExecute() || Boolean(blockedReason()))
  const shouldPollDecision = createMemo(() => {
    const stage = decision()?.stage
    return !stage || ["created", "clarifying", "requirement_ready", "dsl_ready", "skill_matched", "context_ready", "plan_ready", "waiting_user"].includes(stage)
  })

  async function refreshDecision() {
    const input = source()
    if (!input) {
      requestSeq += 1
      setDecision(undefined)
      return
    }
    const seq = ++requestSeq
    const next = await fetchVelaPlanDecision(input.apiUrl, input.taskId)
    if (seq === requestSeq) setDecision(next)
  }

  createEffect(() => {
    source()
    void refreshDecision()
  })

  createEffect(() => {
    const input = source()
    if (!input || canExecute() || !shouldPollDecision()) return
    const interval = window.setInterval(() => {
      void refreshDecision()
    }, 2500)
    onCleanup(() => window.clearInterval(interval))
  })

  async function executePlan() {
    const input = source()
    if (!input || busy()) return
    setBusy(true)
    setError(undefined)
    const result = await executeVelaPlan(input.apiUrl, input.taskId)
    setBusy(false)
    if (!result?.accepted) {
      setError("执行入口暂不可用，请稍后重试。")
      void refreshDecision()
      return
    }
    props.onExecuted?.()
    void refreshDecision()
  }

  async function revisePlan() {
    const input = source()
    if (!input || busy()) return
    setBusy(true)
    setError(undefined)
    const result = await reviseVelaPlan(input.apiUrl, input.taskId)
    setBusy(false)
    if (!result?.accepted) {
      setError("暂时无法请求 agent 修订计划，请稍后重试。")
      void refreshDecision()
      return
    }
    void refreshDecision()
  }

  return (
    <Show when={shouldShowDock()}>
      <div class="mb-2 rounded-lg border border-border-weak-base bg-background-base/95 px-3 py-2 shadow-[var(--v2-elevation-raised)]">
        <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div class="min-w-0">
            <div class="text-13-medium text-text-base">{canExecute() ? "计划已准备好" : "计划需要补充"}</div>
            <div class="text-12-regular text-text-weak">
              {blockedReason() ?? "确认后 Vela 会切换到执行权限，并继续使用当前 OpenCode 会话。"}
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <Show when={props.onRefine}>
              <button
                type="button"
                class="rounded-md border border-border-weak-base px-2.5 py-1.5 text-12-medium text-text-base transition-colors hover:bg-background-strong"
                onClick={props.onRefine}
              >
                继续改计划
              </button>
            </Show>
            <Show when={decision()?.canRevisePlan}>
              <button
                type="button"
                class="rounded-md bg-text-base px-2.5 py-1.5 text-12-medium text-background-base transition-opacity disabled:opacity-60"
                disabled={busy()}
                onClick={() => void revisePlan()}
              >
                {busy() ? "修订中" : "让 agent 修订计划"}
              </button>
            </Show>
            <Show when={canExecute()}>
              <button
                type="button"
                class="rounded-md bg-text-base px-2.5 py-1.5 text-12-medium text-background-base transition-opacity disabled:opacity-60"
                disabled={busy()}
                onClick={() => void executePlan()}
              >
                {busy() ? "执行中" : "执行计划"}
              </button>
            </Show>
          </div>
        </div>
        <Show when={error()}>
          {(value) => <div class="mt-2 text-12-regular text-text-danger-base">{value()}</div>}
        </Show>
      </div>
    </Show>
  )
}

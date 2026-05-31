import { createEffect, createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { Markdown } from "@opencode-ai/ui/markdown"
import { ScrollView } from "@opencode-ai/ui/scroll-view"
import { fetchVelaArtifactWorkspace, type VelaArtifactWorkspace } from "./vela-api"
import { VelaPlanDecisionDock } from "./vela-plan-decision-dock"

export function VelaArtifactPanel(props: { taskId?: string; apiUrl?: string }) {
  const source = createMemo(() => {
    if (!props.taskId || !props.apiUrl) return
    return { taskId: props.taskId, apiUrl: props.apiUrl }
  })
  const [workspace, setWorkspace] = createSignal<VelaArtifactWorkspace>()
  const [loading, setLoading] = createSignal(false)
  let requestSeq = 0
  const files = createMemo(() => workspace()?.files ?? [])

  async function refreshWorkspace() {
    const input = source()
    if (!input) {
      requestSeq += 1
      setWorkspace(undefined)
      setLoading(false)
      return
    }
    const seq = ++requestSeq
    setLoading(true)
    const next = await fetchVelaArtifactWorkspace(input.apiUrl, input.taskId)
    if (seq !== requestSeq) return
    setWorkspace(next)
    setLoading(false)
  }

  createEffect(() => {
    source()
    void refreshWorkspace()
  })

  return (
    <div data-vela-artifact-panel class="h-full min-h-0 bg-background-base">
      <ScrollView class="h-full">
        <div class="px-6 pt-4 pb-10 flex flex-col gap-4">
          <div class="flex items-center justify-between gap-3">
            <div>
              <div class="text-13-medium text-text-strong">工作流计划</div>
              <div class="mt-1 text-11-regular text-text-weaker">{workspace()?.root ?? ".vela/tasks"}</div>
            </div>
            <Show when={workspace()?.sessionContinuity === "same_primary_session"}>
              <div class="rounded-full border border-border-weak-base bg-surface-raised-base px-2 py-1 text-11-regular text-text-weak">
                同一会话
              </div>
            </Show>
          </div>

          <VelaPlanDecisionDock taskId={props.taskId} apiUrl={props.apiUrl} refreshKey={workspace()?.files.length ?? 0} />

          <Switch>
            <Match when={loading()}>
              <div class="rounded-md border border-border-weak-base bg-surface-base px-3 py-3 text-12-regular text-text-weak">
                正在读取产物...
              </div>
            </Match>
            <Match when={!workspace()}>
              <div class="rounded-md border border-border-weak-base bg-surface-base px-3 py-3 text-12-regular text-text-weak">
                暂无可读取的 Vela 产物。
              </div>
            </Match>
            <Match when={true}>
              <For each={files()}>
                {(file) => (
                  <section data-vela-artifact-file={file.key} class="rounded-md border border-border-weak-base bg-surface-base">
                    <header class="flex items-center justify-between gap-3 border-b border-border-weaker-base px-3 py-2">
                      <div class="text-12-medium text-text-strong">{file.label}</div>
                      <code class="min-w-0 truncate text-11-regular text-text-weaker">{file.path}</code>
                    </header>
                    <div class="px-3 py-3">
                      <Show
                        when={file.content.trim().length > 0}
                        fallback={<div class="text-12-regular text-text-weaker">尚未写入。</div>}
                      >
                        <Markdown text={file.content} class="text-12-regular" />
                      </Show>
                    </div>
                  </section>
                )}
              </For>
            </Match>
          </Switch>
        </div>
      </ScrollView>
    </div>
  )
}

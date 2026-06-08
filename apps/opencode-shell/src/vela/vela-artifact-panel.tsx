import { createEffect, createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { Markdown } from "@opencode-ai/ui/markdown"
import { ScrollView } from "@opencode-ai/ui/scroll-view"
import { fetchVelaArtifactWorkspace, type VelaArtifactWorkspace } from "./vela-api"

export function VelaArtifactPanel(props: { taskId?: string; apiUrl?: string }) {
  const source = createMemo(() => {
    if (!props.taskId || !props.apiUrl) return
    return { taskId: props.taskId, apiUrl: props.apiUrl }
  })
  const [workspace, setWorkspace] = createSignal<VelaArtifactWorkspace>()
  const [loading, setLoading] = createSignal(false)
  const [selectedKey, setSelectedKey] = createSignal<string>()
  let requestSeq = 0
  const files = createMemo(() => workspace()?.files ?? [])
  const selectedFile = createMemo(() => files().find((file) => file.key === selectedKey()) ?? files()[0])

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

  createEffect(() => {
    const file = selectedFile()
    if (!file) {
      if (selectedKey()) setSelectedKey(undefined)
      return
    }
    if (selectedKey() !== file.key) setSelectedKey(file.key)
  })

  return (
    <div data-vela-artifact-panel class="h-full min-h-0 bg-background-base">
      <ScrollView class="h-full">
        <div class="flex min-h-full flex-col">
          <div class="sticky top-0 z-10 border-b border-border-weak-base bg-background-base px-5 pt-4">
            <div class="flex items-center justify-between gap-3">
              <div>
                <div class="text-13-medium text-text-strong">产物</div>
                <div class="mt-1 text-11-regular text-text-weaker">{workspace()?.root ?? ".vela/tasks"}</div>
              </div>
              <Show when={workspace()?.sessionContinuity === "same_primary_session"}>
                <div class="rounded-full border border-border-weak-base bg-surface-raised-base px-2 py-1 text-11-regular text-text-weak">
                  同一会话
                </div>
              </Show>
            </div>
            <Show when={files().length > 0}>
              <div role="tablist" aria-label="Vela 产物文件" class="mt-4 flex gap-1">
                <For each={files()}>
                  {(file) => (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={selectedFile()?.key === file.key ? "true" : "false"}
                      class="border-b-2 px-3 py-2 text-12-medium text-text-weak transition-colors"
                      classList={{
                        "border-accent-base text-text-strong": selectedFile()?.key === file.key,
                        "border-transparent hover:text-text": selectedFile()?.key !== file.key,
                      }}
                      onClick={() => setSelectedKey(file.key)}
                    >
                      {file.label}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>

          <div class="flex flex-1 flex-col px-5 py-4">
            <Switch>
              <Match when={loading()}>
                <div class="text-12-regular text-text-weak">正在读取产物...</div>
              </Match>
              <Match when={!workspace()}>
                <div class="text-12-regular text-text-weak">暂无可读取的 Vela 产物。</div>
              </Match>
              <Match when={files().length === 0}>
                <div class="text-12-regular text-text-weak">暂无可读取的 Vela 产物。</div>
              </Match>
              <Match when={true}>
                <Show when={selectedFile()} keyed>
                  {(file) => (
                    <section data-vela-artifact-file={file.key} class="min-h-0">
                      <header class="mb-4 flex min-w-0 items-center justify-between gap-3 border-b border-border-weaker-base pb-2">
                        <div class="text-12-medium text-text-strong">{file.label}</div>
                        <code class="min-w-0 truncate text-11-regular text-text-weaker">{file.path}</code>
                      </header>
                      <Show
                        when={file.content.trim().length > 0}
                        fallback={<div class="text-12-regular text-text-weaker">尚未写入。</div>}
                      >
                        <Markdown text={file.content} class="text-12-regular" />
                      </Show>
                    </section>
                  )}
                </Show>
              </Match>
            </Switch>
          </div>
        </div>
      </ScrollView>
    </div>
  )
}

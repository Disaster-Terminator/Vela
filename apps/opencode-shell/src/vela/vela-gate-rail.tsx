import { createMemo, createResource, createSignal, For, Show } from "solid-js"
import { artifactGateSummary, artifactWorkspaceEntries, fetchVelaArtifactGates } from "./vela-api"
import { buildVelaMetadataEntries, formatVelaMetadataClipboard, type VelaMetadataInput } from "./vela-metadata"

export function VelaGateRail(
  props: { taskId?: string; apiUrl?: string; onOpenArtifacts?: () => void } & VelaMetadataInput,
) {
  const source = createMemo(() => {
    if (!props.taskId || !props.apiUrl) return
    return { taskId: props.taskId, apiUrl: props.apiUrl }
  })
  const [copied, setCopied] = createSignal(false)
  const [gates] = createResource(source, (input) => fetchVelaArtifactGates(input.apiUrl, input.taskId))
  const summary = createMemo(() => {
    const value = gates()
    return value ? artifactGateSummary(value) : undefined
  })
  const workspaceEntries = createMemo(() => {
    const value = gates()
    return value ? artifactWorkspaceEntries(value) : []
  })
  const metadata = createMemo(() =>
    buildVelaMetadataEntries({
      taskId: props.taskId,
      sessionId: props.sessionId,
      routeDir: props.routeDir,
      apiUrl: props.apiUrl,
      homeUrl: props.homeUrl,
      serverUrl: props.serverUrl,
      debugChrome: props.debugChrome,
    }),
  )

  function copyMetadata() {
    const text = formatVelaMetadataClipboard(metadata())
    if (!text) return
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    })
  }

  return (
    <Show when={gates()}>
      {(value) => (
        <section data-vela-gate-rail data-session-continuity={value().sessionContinuity}>
          <div data-vela-gate-summary>
            <span data-vela-gate-summary-label>交付门禁</span>
            <span data-vela-gate-summary-count>
              {summary()?.ready ?? 0}/{summary()?.total ?? 0}
            </span>
          </div>
          <div data-vela-gate-list>
            <For each={value().gates.filter((gate) => gate.required)}>
              {(gate) => (
                <span data-vela-gate={gate.kind} data-status={gate.status} title={gate.label}>
                  {gate.label}
                </span>
              )}
            </For>
          </div>
          <Show when={workspaceEntries().length > 0}>
            <button
              type="button"
              data-vela-artifact-workspace
              title={workspaceEntries().map((entry) => `${entry.label}: ${entry.path}`).join("\n")}
              onClick={props.onOpenArtifacts}
            >
              <span data-vela-artifact-workspace-label>计划</span>
              <div data-vela-artifact-workspace-files>
                <For each={workspaceEntries()}>
                  {(entry) => (
                    <span data-vela-artifact-path={entry.key}>
                      {entry.label}
                      <code>{entry.path}</code>
                    </span>
                  )}
                </For>
              </div>
            </button>
          </Show>
          <Show when={metadata().length > 0}>
            <details data-vela-metadata>
              <summary>元数据</summary>
              <div data-vela-metadata-panel>
                <div data-vela-metadata-actions>
                  <span>任务调试信息</span>
                  <button type="button" onClick={copyMetadata}>
                    {copied() ? "已复制" : "复制"}
                  </button>
                </div>
                <For each={metadata()}>
                  {(entry) => (
                    <div data-vela-metadata-row data-key={entry.key}>
                      <span>{entry.label}</span>
                      <code title={entry.value}>{entry.value}</code>
                    </div>
                  )}
                </For>
              </div>
            </details>
          </Show>
        </section>
      )}
    </Show>
  )
}

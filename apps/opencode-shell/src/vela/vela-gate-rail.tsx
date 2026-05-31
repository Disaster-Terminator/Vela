import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { artifactGateSummary, artifactWorkspaceEntries, fetchVelaArtifactGates, type VelaArtifactGates } from "./vela-api"
import { buildVelaTraceAnchor, type VelaMetadataInput } from "./vela-metadata"

export function VelaGateRail(
  props: { taskId?: string; apiUrl?: string; onOpenArtifacts?: () => void } & VelaMetadataInput,
) {
  const source = createMemo(() => {
    if (!props.taskId || !props.apiUrl) return
    return { taskId: props.taskId, apiUrl: props.apiUrl }
  })
  const [gates, setGates] = createSignal<VelaArtifactGates>()
  let requestSeq = 0
  const summary = createMemo(() => {
    const value = gates()
    return value ? artifactGateSummary(value) : undefined
  })
  const workspaceEntries = createMemo(() => {
    const value = gates()
    return value ? artifactWorkspaceEntries(value) : []
  })
  const traceAnchor = createMemo(() =>
    buildVelaTraceAnchor({
      taskId: props.taskId,
      sessionId: props.sessionId,
    }),
  )

  async function refreshGates() {
    const input = source()
    if (!input) {
      requestSeq += 1
      setGates(undefined)
      return
    }
    const seq = ++requestSeq
    const next = await fetchVelaArtifactGates(input.apiUrl, input.taskId)
    if (seq === requestSeq) setGates(next)
  }

  createEffect(() => {
    source()
    void refreshGates()
  })

  return (
    <Show when={gates()}>
      {(value) => (
        <section
          data-vela-gate-rail
          data-session-continuity={value().sessionContinuity}
          data-vela-trace-id={traceAnchor()?.id}
          data-vela-task-id={traceAnchor()?.taskId}
        >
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
        </section>
      )}
    </Show>
  )
}

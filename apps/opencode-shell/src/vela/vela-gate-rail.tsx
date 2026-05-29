import { createMemo, createResource, For, Show } from "solid-js"
import { artifactGateSummary, fetchVelaArtifactGates } from "./vela-api"

export function VelaGateRail(props: { taskId?: string; apiUrl?: string }) {
  const source = createMemo(() => {
    if (!props.taskId || !props.apiUrl) return
    return { taskId: props.taskId, apiUrl: props.apiUrl }
  })
  const [gates] = createResource(source, (input) => fetchVelaArtifactGates(input.apiUrl, input.taskId))
  const summary = createMemo(() => {
    const value = gates()
    return value ? artifactGateSummary(value) : undefined
  })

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
        </section>
      )}
    </Show>
  )
}

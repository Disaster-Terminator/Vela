import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import {
  artifactGateSummary,
  artifactWorkspaceEntries,
  createVelaPullRequest,
  fetchVelaArtifactGates,
  fetchVelaTaskSnapshot,
  velaPrActionState,
  type VelaArtifactGates,
  type VelaTaskSnapshot,
} from "./vela-api"
import type { VelaMetadataInput } from "./vela-metadata"

export function VelaGateRail(
  props: { taskId?: string; apiUrl?: string; onOpenArtifacts?: () => void } & VelaMetadataInput,
) {
  const source = createMemo(() => {
    if (!props.taskId || !props.apiUrl) return
    return { taskId: props.taskId, apiUrl: props.apiUrl }
  })
  const [gates, setGates] = createSignal<VelaArtifactGates>()
  const [snapshot, setSnapshot] = createSignal<VelaTaskSnapshot>()
  const [creatingPr, setCreatingPr] = createSignal(false)
  const [prError, setPrError] = createSignal<string>()
  let requestSeq = 0
  const summary = createMemo(() => {
    const value = gates()
    return value ? artifactGateSummary(value) : undefined
  })
  const workspaceEntries = createMemo(() => {
    const value = gates()
    return value ? artifactWorkspaceEntries(value) : []
  })
  const prAction = createMemo(() => velaPrActionState(snapshot()))
  const prViewAction = createMemo(() => {
    const action = prAction()
    return action.kind === "view" ? action : undefined
  })
  async function refreshGates() {
    const input = source()
    if (!input) {
      requestSeq += 1
      setGates(undefined)
      setSnapshot(undefined)
      return
    }
    const seq = ++requestSeq
    const [nextGates, nextSnapshot] = await Promise.all([
      fetchVelaArtifactGates(input.apiUrl, input.taskId),
      fetchVelaTaskSnapshot(input.apiUrl, input.taskId),
    ])
    if (seq === requestSeq) {
      setGates(nextGates)
      setSnapshot(nextSnapshot)
    }
  }

  async function createPr() {
    const input = source()
    if (!input || creatingPr()) return
    setCreatingPr(true)
    setPrError(undefined)
    try {
      const result = await createVelaPullRequest(input.apiUrl, input.taskId)
      if (!result?.pr) {
        setPrError("PR 创建失败")
      }
      await refreshGates()
    } catch (error) {
      setPrError(error instanceof Error ? error.message : "PR 创建失败")
    } finally {
      setCreatingPr(false)
    }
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
          <Show when={prAction().kind !== "none"}>
            <div data-vela-pr-actions>
              <Show
                when={prViewAction()}
                fallback={
                  <button type="button" data-vela-create-pr disabled={creatingPr()} onClick={() => void createPr()}>
                    {creatingPr() ? "创建中" : "创建 PR"}
                  </button>
                }
              >
                {(action) => (
                  <a data-vela-view-pr href={action().url} target="_blank" rel="noreferrer">
                    查看 PR
                  </a>
                )}
              </Show>
            </div>
          </Show>
          <Show when={prError()}>
            <div data-vela-pr-error>{prError()}</div>
          </Show>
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

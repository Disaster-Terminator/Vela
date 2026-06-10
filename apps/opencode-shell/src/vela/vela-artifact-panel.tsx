import { createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js"
import { Markdown } from "@opencode-ai/ui/markdown"
import { ScrollView } from "@opencode-ai/ui/scroll-view"
import {
  deleteVelaCustomSkill,
  fetchVelaArtifactWorkspace,
  fetchVelaSkillLibrary,
  saveVelaArtifactWorkspaceFile,
  saveVelaCustomSkill,
  type VelaArtifactWorkspace,
  type VelaArtifactWorkspaceFile,
  type VelaSkillEntry,
  type VelaSkillLibrary,
} from "./vela-api"

type WorkspaceTab = "task" | "delivery" | "skills"
type SkillFilter = "custom" | "builtIn"
type SaveStatus =
  | { kind: "artifact"; key: string; message: string }
  | { kind: "skill"; key: string; message: string }

export function VelaArtifactPanel(props: { taskId?: string; apiUrl?: string }) {
  const source = createMemo(() => {
    if (!props.taskId || !props.apiUrl) return
    return { taskId: props.taskId, apiUrl: props.apiUrl }
  })
  const [workspace, setWorkspace] = createSignal<VelaArtifactWorkspace>()
  const [skillLibrary, setSkillLibrary] = createSignal<VelaSkillLibrary>()
  const [loading, setLoading] = createSignal(false)
  const [activeTab, setActiveTab] = createSignal<WorkspaceTab>("delivery")
  const [selectedArtifactKey, setSelectedArtifactKey] = createSignal<string>()
  const [skillFilter, setSkillFilter] = createSignal<SkillFilter>("custom")
  const [selectedSkillKey, setSelectedSkillKey] = createSignal<string>()
  const [saveStatus, setSaveStatus] = createSignal<SaveStatus>()
  let requestSeq = 0

  const deliveryFiles = createMemo(() => workspace()?.files.filter((file) => file.key === "plan" || file.key === "pr") ?? [])
  const selectedArtifact = createMemo(
    () => deliveryFiles().find((file) => file.key === selectedArtifactKey()) ?? deliveryFiles()[0],
  )
  const visibleSkills = createMemo(() => skillLibrary()?.[skillFilter()] ?? [])
  const selectedSkill = createMemo(
    () => visibleSkills().find((skill) => skillKey(skill) === selectedSkillKey()) ?? visibleSkills()[0],
  )
  const artifactSaveMessage = createMemo(() => {
    const status = saveStatus()
    const key = selectedArtifact()?.key
    return status?.kind === "artifact" && status.key === key ? status.message : undefined
  })
  const skillSaveMessage = createMemo(() => {
    const status = saveStatus()
    const skill = selectedSkill()
    return status?.kind === "skill" && skill && status.key === skillKey(skill) ? status.message : undefined
  })

  async function refreshWorkspace(options: { showLoading?: boolean } = {}) {
    const input = source()
    if (!input) {
      requestSeq += 1
      setWorkspace(undefined)
      setSkillLibrary(undefined)
      setLoading(false)
      return
    }
    const seq = ++requestSeq
    if (options.showLoading !== false) setLoading(true)
    const [nextWorkspace, nextSkillLibrary] = await Promise.all([
      fetchVelaArtifactWorkspace(input.apiUrl, input.taskId),
      fetchVelaSkillLibrary(input.apiUrl, input.taskId),
    ])
    if (seq !== requestSeq) return
    setWorkspace(nextWorkspace)
    setSkillLibrary(nextSkillLibrary)
    setLoading(false)
  }

  async function saveArtifact(file: VelaArtifactWorkspaceFile, content: string) {
    const input = source()
    if (!input) return
    setSaveStatus({ kind: "artifact", key: file.key, message: "正在保存..." })
    await saveVelaArtifactWorkspaceFile(input.apiUrl, input.taskId, file.key, content)
    await refreshWorkspace()
    setSaveStatus({ kind: "artifact", key: file.key, message: "已保存" })
  }

  async function saveSkill(skill: VelaSkillEntry, content: string) {
    const input = source()
    if (!input || !skill.editable) return
    const key = skillKey(skill)
    setSaveStatus({ kind: "skill", key, message: "正在保存..." })
    if (skill.scope === "custom") {
      await saveVelaCustomSkill(input.apiUrl, skill.slug, content)
    }
    await refreshWorkspace()
    setSaveStatus({ kind: "skill", key, message: "已保存" })
  }

  async function deleteSkill(skill: VelaSkillEntry) {
    const input = source()
    if (!input || skill.scope !== "custom") return
    if (!window.confirm(`删除自定义 skill「${skill.title}」？`)) return
    setSaveStatus({ kind: "skill", key: skillKey(skill), message: "正在删除..." })
    await deleteVelaCustomSkill(input.apiUrl, skill.slug)
    setSelectedSkillKey(undefined)
    await refreshWorkspace()
    setSaveStatus(undefined)
  }

  createEffect(() => {
    source()
    void refreshWorkspace({ showLoading: true })
  })

  createEffect(() => {
    if (activeTab() !== "skills" || !source()) return
    void refreshWorkspace({ showLoading: false })
    const timer = window.setInterval(() => void refreshWorkspace({ showLoading: false }), 5_000)
    onCleanup(() => window.clearInterval(timer))
  })

  createEffect(() => {
    const files = deliveryFiles()
    const current = selectedArtifactKey()
    if (current && files.some((file) => file.key === current)) {
      return
    }
    const next = files[0]?.key
    if (current !== next) setSelectedArtifactKey(next)
  })

  createEffect(() => {
    const skills = visibleSkills()
    const current = selectedSkillKey()
    if (current && skills.some((skill) => skillKey(skill) === current)) {
      return
    }
    const next = skills[0] ? skillKey(skills[0]) : undefined
    if (current !== next) setSelectedSkillKey(next)
  })

  return (
    <div data-vela-artifact-panel data-vela-workspace-panel class="h-full min-h-0 bg-background-base">
      <ScrollView class="h-full">
        <div class="flex min-h-full flex-col">
          <div class="sticky top-0 z-10 border-b border-border-weak-base bg-background-base px-5 pt-4">
            <div class="flex items-center justify-between gap-3">
              <div>
                <div class="text-13-medium text-text-strong">Vela Workspace</div>
                <div class="mt-1 text-11-regular text-text-weaker">{workspace()?.root ?? ".vela"}</div>
              </div>
              <Show when={workspace()?.sessionContinuity === "same_primary_session"}>
                <div class="rounded-full border border-border-weak-base bg-surface-raised-base px-2 py-1 text-11-regular text-text-weak">
                  同一会话
                </div>
              </Show>
            </div>
            <div role="tablist" aria-label="Vela Workspace" class="mt-4 flex gap-1">
              <WorkspaceTabButton tab="task" active={activeTab()} onClick={setActiveTab}>
                任务
              </WorkspaceTabButton>
              <WorkspaceTabButton tab="delivery" active={activeTab()} onClick={setActiveTab}>
                交付
              </WorkspaceTabButton>
              <WorkspaceTabButton tab="skills" active={activeTab()} onClick={setActiveTab}>
                Skills
              </WorkspaceTabButton>
            </div>
          </div>

          <div class="flex flex-1 flex-col px-5 py-4">
            <Switch>
              <Match when={loading()}>
                <div class="text-12-regular text-text-weak">正在读取 Vela Workspace...</div>
              </Match>
              <Match when={!workspace()}>
                <div class="text-12-regular text-text-weak">暂无可读取的 Vela Workspace。</div>
              </Match>
              <Match when={activeTab() === "task"}>
                <TaskSummary taskId={props.taskId} workspace={workspace()} skillLibrary={skillLibrary()} />
              </Match>
              <Match when={activeTab() === "delivery"}>
                <DeliveryPanel
                  files={deliveryFiles()}
                  selected={selectedArtifact()}
                  selectedKey={selectedArtifactKey()}
                  saveMessage={artifactSaveMessage()}
                  onSelect={setSelectedArtifactKey}
                  onSave={saveArtifact}
                />
              </Match>
              <Match when={activeTab() === "skills"}>
                <SkillsPanel
                  filter={skillFilter()}
                  library={skillLibrary()}
                  selected={selectedSkill()}
                  selectedKey={selectedSkillKey()}
                  saveMessage={skillSaveMessage()}
                  visibleSkills={visibleSkills()}
                  onFilter={setSkillFilter}
                  onSelect={setSelectedSkillKey}
                  onSave={saveSkill}
                  onDelete={deleteSkill}
                />
              </Match>
            </Switch>
          </div>
        </div>
      </ScrollView>
    </div>
  )
}

function WorkspaceTabButton(props: {
  tab: WorkspaceTab
  active: WorkspaceTab
  onClick: (tab: WorkspaceTab) => void
  children: string
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={props.active === props.tab ? "true" : "false"}
      class="border-b-2 px-3 py-2 text-12-medium text-text-weak transition-colors"
      classList={{
        "border-accent-base text-text-strong": props.active === props.tab,
        "border-transparent hover:text-text": props.active !== props.tab,
      }}
      onClick={() => props.onClick(props.tab)}
    >
      {props.children}
    </button>
  )
}

function TaskSummary(props: {
  taskId?: string
  workspace?: VelaArtifactWorkspace
  skillLibrary?: VelaSkillLibrary
}) {
  const files = createMemo(() => props.workspace?.files ?? [])
  return (
    <section class="space-y-4">
      <div>
        <div class="text-12-medium text-text-strong">当前任务</div>
        <div class="mt-2 rounded-md border border-border-weak-base bg-surface-raised-base p-3 text-12-regular text-text-weak">
          <div>Task ID: {props.taskId ?? "未绑定"}</div>
          <div>产物根: {props.workspace?.root ?? ".vela"}</div>
          <div>会话: {props.workspace?.sessionContinuity === "same_primary_session" ? "同一 OpenCode session" : "未知"}</div>
        </div>
      </div>
      <div>
        <div class="text-12-medium text-text-strong">交付文件</div>
        <div class="mt-2 space-y-2">
          <For each={files()}>
            {(file) => (
              <div class="flex items-center justify-between gap-3 rounded-md border border-border-weak-base px-3 py-2 text-12-regular">
                <span class="text-text">{file.label}</span>
                <code class="min-w-0 truncate text-11-regular text-text-weaker">{file.path}</code>
              </div>
            )}
          </For>
        </div>
      </div>
      <div>
        <div class="text-12-medium text-text-strong">Skill Library</div>
        <div class="mt-2 grid grid-cols-2 gap-2 text-center text-11-regular text-text-weak">
          <div class="rounded-md border border-border-weak-base p-2">自定义 {props.skillLibrary?.custom.length ?? 0}</div>
          <div class="rounded-md border border-border-weak-base p-2">内置 {props.skillLibrary?.builtIn.length ?? 0}</div>
        </div>
      </div>
    </section>
  )
}

function DeliveryPanel(props: {
  files: VelaArtifactWorkspaceFile[]
  selected?: VelaArtifactWorkspaceFile
  selectedKey?: string
  saveMessage?: string
  onSelect: (key: string) => void
  onSave: (file: VelaArtifactWorkspaceFile, content: string) => Promise<void>
}) {
  return (
    <section class="min-h-0">
      <Show when={props.files.length > 0} fallback={<div class="text-12-regular text-text-weaker">尚未写入交付产物。</div>}>
        <div role="tablist" aria-label="交付文件" class="mb-4 flex gap-1">
          <For each={props.files}>
            {(file) => (
              <button
                type="button"
                role="tab"
                aria-selected={props.selectedKey === file.key ? "true" : "false"}
                class="rounded-md px-3 py-1.5 text-12-medium text-text-weak transition-colors"
                classList={{
                  "bg-surface-raised-base text-text-strong": props.selectedKey === file.key,
                  "hover:bg-surface-raised-base hover:text-text": props.selectedKey !== file.key,
                }}
                onClick={() => props.onSelect(file.key)}
              >
                {file.label}
              </button>
            )}
          </For>
        </div>
        <Show when={props.selected} keyed>
          {(file) => (
            <EditableMarkdown
              title={file.label}
              path={file.path}
              content={file.content}
              editable={file.editable !== false}
              saveMessage={props.saveMessage}
              onSave={(content) => props.onSave(file, content)}
            />
          )}
        </Show>
      </Show>
    </section>
  )
}

function SkillsPanel(props: {
  filter: SkillFilter
  library?: VelaSkillLibrary
  selected?: VelaSkillEntry
  selectedKey?: string
  saveMessage?: string
  visibleSkills: VelaSkillEntry[]
  onFilter: (filter: SkillFilter) => void
  onSelect: (key: string) => void
  onSave: (skill: VelaSkillEntry, content: string) => Promise<void>
  onDelete: (skill: VelaSkillEntry) => Promise<void>
}) {
  return (
    <section class="min-h-0">
      <Show when={props.library} fallback={<div class="text-12-regular text-text-weaker">暂无可读取的 Skill Library。</div>}>
        <div role="tablist" aria-label="Skill Library" class="mb-4 flex gap-1">
          <SkillFilterButton filter="custom" active={props.filter} count={props.library?.custom.length ?? 0} onClick={props.onFilter}>
            自定义
          </SkillFilterButton>
          <SkillFilterButton filter="builtIn" active={props.filter} count={props.library?.builtIn.length ?? 0} onClick={props.onFilter}>
            内置
          </SkillFilterButton>
        </div>
        <Show when={props.visibleSkills.length > 0} fallback={<div class="text-12-regular text-text-weaker">当前分类暂无 skill。</div>}>
          <div class="mb-4 flex flex-wrap gap-2">
            <For each={props.visibleSkills}>
              {(skill) => (
                <button
                  type="button"
                  class="rounded-md border px-2.5 py-1.5 text-11-medium transition-colors"
                  classList={{
                    "border-accent-base bg-surface-raised-base text-text-strong": props.selectedKey === skillKey(skill),
                    "border-border-weak-base text-text-weak hover:text-text": props.selectedKey !== skillKey(skill),
                  }}
                  onClick={() => props.onSelect(skillKey(skill))}
                >
                  {skill.title}
                </button>
              )}
            </For>
          </div>
          <Show when={props.selected} keyed>
            {(skill) => (
              <EditableMarkdown
                title={skill.title}
                path={skill.path}
                content={skill.content}
                editable={skill.editable}
                readOnlyLabel={skill.scope === "builtin" ? "内置 skill 由 Vela 运行时注入，只读预览" : undefined}
                saveMessage={props.saveMessage}
                onSave={(content) => props.onSave(skill, content)}
                onDelete={skill.scope === "custom" ? () => props.onDelete(skill) : undefined}
              />
            )}
          </Show>
        </Show>
      </Show>
    </section>
  )
}

function SkillFilterButton(props: {
  filter: SkillFilter
  active: SkillFilter
  count: number
  onClick: (filter: SkillFilter) => void
  children: string
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={props.active === props.filter ? "true" : "false"}
      class="rounded-md px-3 py-1.5 text-12-medium text-text-weak transition-colors"
      classList={{
        "bg-surface-raised-base text-text-strong": props.active === props.filter,
        "hover:bg-surface-raised-base hover:text-text": props.active !== props.filter,
      }}
      onClick={() => props.onClick(props.filter)}
    >
      {props.children} {props.count}
    </button>
  )
}

function EditableMarkdown(props: {
  title: string
  path: string
  content: string
  editable: boolean
  readOnlyLabel?: string
  saveMessage?: string
  onSave: (content: string) => Promise<void>
  onDelete?: () => Promise<void>
}) {
  const [editing, setEditing] = createSignal(false)
  const [draft, setDraft] = createSignal(props.content)
  const [saving, setSaving] = createSignal(false)

  createEffect(() => {
    setDraft(props.content)
    setEditing(false)
  })

  async function save() {
    setSaving(true)
    try {
      await props.onSave(draft())
      setEditing(false)
    } finally {
      setSaving(false)
    }
  }

  function cancel() {
    setDraft(props.content)
    setEditing(false)
  }

  return (
    <section class="min-h-0">
      <header class="mb-4 flex min-w-0 items-center justify-between gap-3 border-b border-border-weaker-base pb-2">
        <div class="min-w-0">
          <div class="truncate text-12-medium text-text-strong">{props.title}</div>
          <code class="block min-w-0 truncate text-11-regular text-text-weaker">{props.path}</code>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <Show when={props.saveMessage}>
            <span class="text-11-regular text-text-weaker">{props.saveMessage}</span>
          </Show>
          <Show when={props.editable} fallback={<span class="text-11-regular text-text-weaker">{props.readOnlyLabel ?? "只读"}</span>}>
            <button
              type="button"
              class="rounded-md border border-border-weak-base px-2.5 py-1 text-11-medium text-text-weak hover:text-text"
              onClick={() => (editing() ? cancel() : setEditing(true))}
            >
              {editing() ? "取消" : "编辑"}
            </button>
            <Show when={editing()}>
              <button
                type="button"
                class="rounded-md border border-border-weak-base bg-surface-raised-base px-2.5 py-1 text-11-medium text-text-strong disabled:opacity-50"
                disabled={saving()}
                onClick={() => void save()}
              >
                保存
              </button>
            </Show>
            <Show when={!editing() && props.onDelete}>
              <button
                type="button"
                class="rounded-md border border-border-weak-base px-2.5 py-1 text-11-medium text-text-weak hover:border-text-diff-delete-base hover:text-text-diff-delete-base"
                onClick={() => void props.onDelete?.()}
              >
                删除
              </button>
            </Show>
          </Show>
        </div>
      </header>
      <Show
        when={editing()}
        fallback={
          <Show
            when={props.content.trim().length > 0}
            fallback={<div class="text-12-regular text-text-weaker">尚未写入。</div>}
          >
            <Markdown text={props.content} class="text-12-regular" />
          </Show>
        }
      >
        <textarea
          class="min-h-[420px] w-full resize-y rounded-md border border-border-weak-base bg-background-base p-3 font-mono text-12-regular text-text outline-none focus:border-accent-base"
          value={draft()}
          onInput={(event) => setDraft(event.currentTarget.value)}
        />
      </Show>
    </section>
  )
}

function skillKey(skill: VelaSkillEntry) {
  return `${skill.scope}:${skill.slug}`
}

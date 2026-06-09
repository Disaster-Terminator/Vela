# Vela 计划：Codex Web-like 的 PM-to-PR 需求交付系统

## 0. 当前定案

Vela 的产品抽象不是通用项目管理后台，也不是 OpenCode / Codex Web 的简单套壳。

一句话：

```txt
Vela = Codex Web for PM-to-PR delivery
```

核心形态：

```txt
首页一个需求输入框
Enter 后进入任务页
任务页完成澄清、方案、执行、权限裁定、验证、PR
```

核心边界：

```txt
Vela owns the delivery protocol.
OpenCode is a runtime backend.
```

P0 定案：

```txt
Single OpenCode primary session, Vela-governed workflow protocol.

不是 parallel multi-agent system。
不是 bare OpenCode wrapper。
不是照搬现成项目换皮。
不是 Vela 自研 agent/chat runtime。
```

含义：

```txt
一个 Vela Task 只有一个主执行 workspace / worktree。
一个 Vela Task 是产品级 DeliveryRun。
P0 下，一个 DeliveryRun 绑定一个 task worktree 和一个 OpenCode primary session lineage。
这个 primary session 是运行时主代理和执行事实源。
代码工具调用、文件编辑、bash、diff、权限等通用 agent runtime 能力由 OpenCode 承担。
Vela 不在 primary session 之外再实现一套 Clarifier / Planner / Coder agent loop。
Vela 内部有真实的 Skill / Artifact / Gate / Control Plane 分层：
  Skill package: 约束工作流、澄清槽位、上下文提示、变更策略、验证策略
  Workflow protocol: 将 OpenCode 推进映射成可审查阶段
  Artifact gates: 对 requirement / plan / context / diff / verify / PR 做版本化校验
  Control plane: 管理 session、worktree、权限、停止、steering、重试、PR
OpenCode primary session 可在 Vela stage policy 下使用原生 task / subagent 能力。
这些子代理属于 primary session lineage，不是 Vela 产品层多 agent。
```

P1/P2 再考虑多执行 Agent、team mode、对抗式 review、历史需求召回和跨栈自动类型联动。

当前后端选型门控记录在 `docs/spikes/runtime-orchestrator-boundary.md`：

```txt
Vela does not own the generic agent loop.
Vela owns the workflow loop.
OpenCode owns the tool-capable runtime loop.
```

Phase 1 开工门控记录在 `docs/spikes/backend-start-gate.md`：

```txt
Vela owns context contract and gate.
OpenCode owns read-only agentic exploration.
Read-only is enforced by child-session permissions, not prompt text.
```

P0 设计冻结记录在 `docs/spikes/design-freeze.md`：

```txt
meta.md / pro.md / Retinue 三路审查一致同意当前 P0 架构可以冻结。
冻结范围是产品边界、workflow/orchestrator 主权、stronger-lite context、OpenCode 原生子代理权限边界、artifact 协议、shared attach-first OpenCode server、Vela API 控制面、诚实 verifier、P0 replay 范围和 L1 demo 选择。
剩余风险是实现进度，不是架构阻塞。
```

---

## 1. 赛题需求符合性矩阵

| 赛题要求 | Vela 对应实现 | P0 状态 |
| --- | --- | --- |
| PM 自然语言输入 | 首页单输入框创建 Task | 必做 |
| 澄清 | OpenCode primary session 按 Skill slots 主动提问，Vela 记录澄清 artifact | 必做 |
| 方案 | 同一个 primary session 产出计划，Vela 展示并门控 `delivery-plan` artifact | 必做 |
| 模块定位 | primary session 可用 OpenCode 原生只读 task/subagent 探索，Vela 校验 `context-manifest` | 必做 |
| 代码生成 | 同一个 primary session 在 task worktree 中执行 | 必做 |
| 写入 Conduit 实仓 | 每个 Task 创建 Conduit worktree，真实落盘 diff | 必做 |
| Lint / 单测通过率 | Vela Verifier 独立运行 Skill 指定命令，产出 `verify-report.json` | 必做 |
| 提交 PR | Vela 后端提供 Create PR 入口，成功后记录 PR artifact | 必做 |
| 前端对话页 | Codex Web-like task transcript + bottom steering input + resizable Diff/Logs side panel | 必做 |
| Node 后端 | Vela API / Orchestrator / storage / runner adapter | 必做 |
| AI 编排层 | Skill / OpenCode primary session / Vela workflow control plane 三层真实实现 | 必做 |
| 新需求模式注册 | 新增 Skill 文件定义 slots、DSL、context、change policy、verify | 必做 |
| 人工介入 | 澄清、方案确认、权限审批、失败重试、下游重放 | 必做 |
| 过程留痕 | Task events + artifacts + model calls + OpenCode session metadata | 必做 |
| 可观测性 | 阶段耗时、模型 tokens/latency/cost、工具事件、验证命令 | P0 轻量 |
| 断点重放 | artifact stale/replay 机制；P0 支持从 requirement/plan/execution/verify 重跑 | P0 轻量 |
| 跨栈一致性 | P1 做 fullstack skill，例如 Article `coverImage` | P1 |
| 业务上下文反哺 | P1/P2 做历史 requirement/dsl/plan 召回 | P1/P2 |

风险判断：

```txt
只把用户原始 prompt 丢给 OpenCode 一次到底 = 不满足赛题。

Vela 给一个 OpenCode primary session 注入 Skill / workflow / artifact gate / permission policy，
并把 OpenCode 原生提问、task 子代理、工具调用、权限、diff、日志映射成 Vela 产品协议 = 满足赛题。

Vela 不自研 agent/chat runtime；原创性来自工作流协议、产物门控、可观测 UI、验证和 PR 交付闭环。
```

---

## 2. 产品信息架构

### 2.1 首页

首页尽量贴近 Codex Web 语义：

```txt
一个主输入框
一个默认 Conduit sandbox 提示
一个可折叠设置入口
```

默认不展示工程师配置项。

隐藏设置：

```txt
Repository: Conduit sandbox
Base branch
Execution mode: safe-yolo
Skill mode: auto
Model/provider: Doubao via OpenCode
```

首页不做：

```txt
项目管理后台
多 agent 对比入口
GitHub token 输入
复杂表单式任务创建
```

### 2.2 任务页

任务页是 Vela 的核心。

推荐布局：

```txt
顶部：task title / repo / branch / diff stats / Create PR
主体：居中的 Codex Web-like task transcript
底部：单一 task input，运行中可 steering / stop，完成后可 follow-up
侧栏：可关闭、可拖动调整宽度的 review panel
```

Transcript 内容：

```txt
初始需求卡片
澄清消息
计划确认
执行过程摘要
OpenCode-derived tool / shell / permission events
最终 Summary
Testing
changed files / diff file array
```

Review side panel：

```txt
Diff
Logs
```

侧栏行为：

```txt
任务运行中默认关闭或显示日志摘要。
点击 runtime/status component 打开 Logs。
点击最终回复里的 changed files / diff file array 打开 Diff。
任务完成时自动打开侧栏，默认 Diff。
侧栏宽度至少占页面一半以上，和 transcript 宽度可左右拖动调整。
```

不做工程后台式三栏布局。Timeline / artifacts / permission 以 transcript 消息、inline cards、review panel 的形式出现。

---

## 3. 前端来源与复用边界

Vela Web 的产品形态以 Codex Web HTML / 截图作为交互和视觉标尺，但不复制其代码或私有资产。

前端实现口径已经明确：Vela 自研 Codex Web-like shell，公开 OSS 只作为组件和基础设施来源，不整站迁移其他应用。

可使用的公开组件 / 基础设施：

```txt
React / Vite app structure
Radix / shadcn-style UI primitives
lucide-react icons
CodeMirror merge / diff viewer
react-resizable-panels 或等价公开组件
toast / dialog / button / textarea 等基础 UI 组件
```

删除或替换：

```txt
任何第三方应用的整站信息架构
任何第三方应用的私有业务语义
前端 GitHub token
前端直连 OpenCode server / SDK
Dashboard / 项目后台式三栏信息架构
一次到底 startTask 模型
```

重塑：

```txt
首页：single requirement box
任务页：transcript-first delivery workflow page
消息：interactive Vela chat / steering input
状态：Vela stage state machine
侧栏：Diff / Logs review panel
```

具体边界见 `docs/spikes/frontend-source-boundary.md`。P0/P1 推荐继续使用 Vite React，而不是引入 Next.js：Vela 是本地交互式工具，不需要 SSR/SEO/API routes；Vite 与 Fastify API 的分层更清晰。

---

## 4. 系统架构

```txt
apps/
  web/                 # Vela-owned Codex Web-like UI
  api/                 # Node API and orchestrator host

packages/
  core/                # shared task/event/artifact types
  storage/             # SQLite persistence
  skills/              # declarative Skill registry
  dsl/                 # DSL schemas and validators
  orchestrator/        # task state machine and stage transitions
  model-adapter/       # Doubao/OpenAI-compatible direct calls for planning stages
  opencode-runner/     # adapter around OpenCode server/sdk
  repo-runner/         # worktree, git diff, commit, PR handoff
  verifier/            # lint/test/build command runner
  artifacts/           # artifact builders and auditors

sandbox-repo/
  conduit/             # Conduit fork/base clone
```

技术栈：

```txt
Node / TypeScript
pnpm workspace
Fastify
SQLite
Drizzle + better-sqlite3
Zod
OpenCode SDK/server
Doubao seed 2.0 lite
git worktree
Octokit for PR
Conduit version/scripts discovered from sandbox-repo/package.json at runtime
```

P0 不引入容器集群。隔离方式先用：

```txt
Conduit base clone
git worktree per task
task branch
OpenCode started/connected with task worktree as directory
```

### 4.1 P0 初始化硬决策

这些不是后续细节，而是 MVP 能否跑通的前置决策。

```txt
Conduit repo:
  sandbox-repo/conduit 是 TonyMckes/conduit-realworld-example-app 的 fork/clone。
  P0 可以裁剪子集，但必须保留真实 Conduit git history / package scripts / app layout。
  实际 repo path 由 VELA_SANDBOX_REPO_PATH 显式指定；开发期不硬编码本机路径，不自动 clone。
  VELA_SANDBOX_REPO_PATH 可以是相对路径或绝对路径，启动后统一解析为绝对路径。
  技术版本以目标仓库 package.json 为准。

Branching:
  base branch: main 或 demo-base，初始化时固定。
  task branch: vela/task-{taskId}-{slug}。
  worktree root: VELA_WORKTREE_ROOT；未配置时默认 ./.vela-worktrees，相对 Vela API 进程 cwd 解析。
  worktree path: {VELA_WORKTREE_ROOT}/{safeTaskId}。
  VELA_SANDBOX_REPO_PATH 与 VELA_WORKTREE_ROOT 不能相等，也不能互相包含。
  OpenCode directory、diff、verify、PR 均只能使用 runtime binding 中登记的 task worktree path。

Verifier:
  初始化后立即读取 Conduit package scripts。
  Skill verify.commands 必须引用真实存在的 scripts。
  如果 Conduit 没有 lint script，P0 不伪造 lint 绿勾，而是在 README 说明实际验证命令。

PR:
  P0 使用 Octokit，不保留 gh CLI 双实现。
  GitHub token 只在后端环境变量/安全配置中出现。
  前端只展示 PR 状态和链接。
```

初始化完成前必须把以上内容写入 README / env 示例 / task completion checklist。

---

## 5. 分层边界

### 5.1 Vela 自研

Vela 自研的是交付协议和 workflow orchestrator，不是通用 Agent runtime。

核心边界：

```txt
Vela does not own the generic agent loop.
Vela owns the workflow loop.
OpenCode owns the tool-capable runtime loop.
```

自研范围：

```txt
Task state machine
Task event schema
Artifact schema and versioning
Skill schema / registry / matcher
Clarification slot policy
DSL schema / validator
Context Manifest builder
Delivery Plan builder
OpenCode execution packet builder
Permission event bridge
Change Artifact auditor
Verifier policy
Replay/stale dependency graph
PR creation and handoff
```

Vela 最小工作流循环：

```txt
runStage(stage, inputs):
  load task state and upstream artifacts
  bind matching Skill contract
  render stage prompt and schema
  call model or OpenCode runtime adapter
  parse artifact candidate
  validate locally
  persist event and artifact version
  transition, retry, or ask for human gate
```

这不是通用 agent loop。工具调用、文件编辑、bash、diff、权限、abort、message stream 等运行时能力交给 OpenCode。

### 5.1.1 Skill Package 边界

Skill 不是纯提示词，也不是脱离 Agent 生态的纯 schema。

P0 决策：

```txt
Vela Skill = schema-backed Agent Skill package
```

包形态：

```txt
skills/<skill-id>/
  SKILL.md              # OpenCode / Agent Skills-compatible runtime instructions
  contract.json         # Vela orchestrator source of truth
  templates/            # optional execution/context prompt templates
  examples/             # optional few-shot or expected artifacts
  scripts/              # optional validators/helpers
```

边界：

```txt
contract.json:
  Skill match, clarification slots, DSL contract, context strategy,
  plan template, change policy, verifier commands.

SKILL.md:
  Runtime procedure, examples, edge cases, and references for OpenCode/model
  execution. It is not parsed by Vela as policy.
```

原因：

```txt
prompt-only Skill 无法稳定驱动澄清、上下文定位、变更策略和验证。
schema-only Skill 会脱离 OpenCode/Claude-compatible SKILL.md 生态。
contract + SKILL.md 的 package 形态既满足赛题的注册式扩展，也避免自研通用 Agent runtime。
```

P0 可以继续用 TypeScript fixture 承载三条冻结 Skill，但实现方向必须兼容上述 package 形态。
后续如果新增需求模式，应新增一个 Skill package；主干只做 registry 加载、schema 校验和 artifact gate。

### 5.2 OpenCode 借用

OpenCode 是 tool-capable runtime backend。

借用范围：

```txt
Doubao 驱动的 coding agent
model/provider configuration
file read/edit/write tools
bash/grep/glob/lsp 等工具链
permission allow/ask/deny 机制
session messages and tool events
session abort/fork/revert/diff APIs
OpenCode server / SDK
```

不自研这些能力的原因：

```txt
它们不是赛题差异化重点。
OpenCode 已经是成熟实现。
仓促自研更容易不稳定，也更难在 3 周内交付。
```

### 5.3 前端耦合边界

前端不直接依赖 OpenCode server/sdk。

前端只认识 Vela 协议：

```ts
Task
TaskEvent
Artifact
PermissionRequest
ExecutionStatus
DiffSummary
VerifyReport
PrArtifact
```

后端通过 adapter 连接 OpenCode：

```txt
Web UI
  -> Vela API
    -> Vela Orchestrator
      -> OpenCodeRunner adapter
        -> OpenCode server/sdk
```

禁止：

```txt
Web UI 直接调用 /session/:id/message
Web UI 直接持有 OpenCode permissionID
Web UI 直接使用 OpenCode Part/FileDiff 类型
```

原因：

```txt
OpenCode 是可替换执行后端。
Vela task protocol 才是产品协议。
```

但这不等于隐藏 OpenCode 状态。

P0 前端应该有一个 OpenCode-derived execution panel：

```txt
OpenCode/tool event stream
current execution status
pending permission card
abort button
steering input
retry button
diff/log views
```

这些是 Vela 控制面，不是 raw OpenCode 控制面：

```txt
用户感觉是在直接操作执行器。
前端实际调用 Vela API。
Vela 再翻译为 OpenCode abort / permission reply / prompt_async / diff 等调用。
```

禁止的是前端绕过 Vela 直连 OpenCode server，不是禁止展示 OpenCode 事件。

### 5.4 Adapter 隔离规则

`OpenCodeRunner` 只存在于后端实现层，不进入 API DTO 和前端类型系统。

```txt
API layer cannot export OpenCode SDK types.
Storage cannot require OpenCode session objects to replay a task.
Frontend cannot import OpenCode types "just for typing".
```

OpenCodeRunner 只能向 Vela 返回领域事件：

```ts
type ExecutionEvent =
  | { type: "execution_started"; executionId: string; worktreePath: string }
  | { type: "tool_call"; tool: string; summary: string; rawRef?: string }
  | { type: "permission_required"; request: PermissionRequest }
  | { type: "execution_message"; summary: string; rawRef?: string }
  | { type: "execution_failed"; category: "provider" | "permission" | "tool" | "timeout" | "unknown"; retryable: boolean; summary: string }
  | { type: "execution_completed"; diffRef?: string };
```

OpenCode 原始对象只允许存入：

```txt
rawPayload
rawRef
opencodeSessionId
opencodeMessageId
```

它们是审计证据，不是 Vela 的控制模型。

---

## 6. AI 编排层

P0 不自研 agent/chat runtime。Vela 的 task 是产品级 DeliveryRun；P0 下它绑定一个 OpenCode primary session lineage，这个 session 是运行时主代理和执行事实源。

Vela 的 AI 编排层是 workflow control plane，不是第二套 agent loop：

```txt
Task/worktree/session binding
Skill package selection
stage prompt / workflow instruction injection
artifact schema and gate validation
permission/stop/steering/PR control surface
OpenCode event normalization
independent verifier and PR handoff
```

OpenCode primary session 负责真正的 agentic behavior：

```txt
clarify requirement by asking the user
use tools to inspect repository
use OpenCode-native task/subagent activity when allowed
write plan and execution notes
edit files in the task worktree
run or request tool commands under permission policy
answer steering messages
surface permission and question events
```

Vela 不把这些能力拆成自己调用 Doubao 的 Clarifier / Planner / Context / Coder agent。P0 的阶段是产品状态和产物门控，不是独立 agent runtime。

```txt
Requirement phase:
  Vela records the initial requirement and clarification answers as artifacts.
  P1a may move the full clarification narration into the primary session.

Plan phase:
  Vela produces and validates the delivery plan from Skill/context gates.
  P1a may let the primary session draft the plan narrative.
  Vela validates required sections and shows the plan for user approval.

Context phase:
  Vela validates selected files, evidence, hashes, and missing context.
  P1a may let the primary session or read-only OpenCode task/subagent fill evidence.

Execution phase:
  Vela creates or binds the OpenCode primary session and sends the approved ExecutionContract.
  OpenCode modifies the task worktree under permission policy.

Audit phase:
  Vela parses git diff and checks Skill change policy.

Verify phase:
  Vela independently runs required commands and records a VerifyReport.

PR phase:
  Vela exposes PR creation only after audit/verify gates pass.
```

这满足赛题的 Agent / Skill / Orchestrator 分层：

```txt
Agent = one OpenCode primary session per Vela task
Skill = versioned workflow capability package read by that session and validated by Vela
Orchestrator = Vela control plane around session lifecycle, gates, artifacts, permissions, verification, PR
```

### 6.1 Workflow phase 必须是真门控

为避免被评为“只是 prompt 串联”，每个 phase 必须有真实可测试门控，而不是 Vela 自己另起模型聊天：

```txt
Requirement:
  gate: required Skill slots answered or intentionally defaulted
  artifact: requirement

Plan:
  gate: plan references requirement, scope, files/surfaces, verify strategy, risks
  artifact: delivery_plan

Context:
  gate: selected files exist, hashes recorded, missing evidence explicit
  artifact: context_manifest

Execution:
  gate: OpenCode primary session is bound to task worktree and ExecutionContract
  artifact: opencode_execution

Audit:
  gate: diff obeys allowed/forbidden globs and max file policy
  artifact: change_artifact

Verify:
  gate: required commands have concrete exit codes and status
  artifact: verify_report
```

P0 tests should cover at least:

```txt
Skill matching and required-slot detection
DSL validation
Context manifest path validation
Change policy audit
Verifier report generation from command results
OpenCodeRunner event translation with mocked SDK events
```

---

## 7. Skill 设计

Skill 是 Vela 的核心抽象。

一个 Skill 至少定义：

```ts
type Skill = {
  id: string;
  schemaVersion: string;
  version: string;
  name: string;
  description: string;
  match: {
    intents: string[];
    entities: string[];
    layers: Array<"frontend" | "backend" | "db" | "test">;
    examples: string[];
    keywords?: string[];
  };
  clarificationSlots: Array<{
    name: string;
    question: string;
    required: boolean;
    defaultValue?: unknown;
  }>;
  dslSchema: {
    schemaVersion: string;
    jsonSchema: unknown;
  };
  contextStrategy: {
    likelyFileGlobs: string[];
    symbolHints: string[];
    routeHints?: string[];
    searchTerms?: string[];
    excludeGlobs?: string[];
    evidenceRequired: boolean;
  };
  planTemplate: Array<{
    title: string;
    layer: "frontend" | "backend" | "db" | "test" | "repo";
    fileRoles: string[];
  }>;
  changePolicy: {
    allowedFileGlobs: string[];
    forbiddenFileGlobs: string[];
    maxFilesChanged: number;
    requireHumanApprovalWhen?: string[];
  };
  verify: {
    commands: string[];
    expectedSignals?: string[];
  };
};
```

P0 Skills：

```txt
frontend-display-derived-field
frontend-highlight-list-items
frontend-add-tab
```

对应公开 L1：

```txt
文章详情页新增字数统计
Popular Tags 侧边栏前 5 个打标
个人主页新增 About Me Tab
```

P1 Skills：

```txt
fullstack-add-article-field
fullstack-add-comment-action
fullstack-add-article-status
```

---

## 8. Artifact 协议

聊天只是输入方式，artifact 才是推进依据。

P0 artifacts：

```txt
requirement.md
dsl.json
skill-match.json
context-manifest.json
delivery-plan.md
opencode-execution.json
change-artifact.json
verify-report.json
pr-artifact.json
```

### 8.0 Chat 到 Artifact 的协议

Vela 不是“聊天窗口贴模型输出”。每条用户消息都会被 Orchestrator 解释成命令，并最终产生 artifact 变更或显式等待。

```txt
TaskMessage
  -> OrchestratorCommand
  -> AgentStage
  -> ArtifactMutation
  -> TaskEvent
  -> UI update
```

最小类型：

```ts
type TaskMessage = {
  id: string;
  taskId: string;
  role: "user" | "assistant" | "system";
  content: string;
  stage: TaskStage;
  createdAt: string;
};

type OrchestratorCommand =
  | { type: "answer_clarification"; slot: string; value: unknown }
  | { type: "revise_requirement"; instruction: string }
  | { type: "approve_requirement" }
  | { type: "approve_plan" }
  | { type: "execution_followup"; instruction: string }
  | { type: "respond_permission"; permissionId: string; response: "once" | "always" | "reject" }
  | { type: "replay"; from: "requirement" | "plan" | "execution" | "verify" }
  | { type: "cancel" };

type ArtifactMutation = {
  artifact: ArtifactKind;
  previousVersion?: number;
  nextVersion: number;
  reason: string;
  sourceMessageId?: string;
  sourceAgent: "clarifier" | "planner" | "context" | "coder" | "auditor" | "verifier" | "system";
};
```

UI 必须能展示：

```txt
这条消息更新了哪个 artifact。
哪些下游 artifact 因此 stale。
下一步等待用户、模型、OpenCode 还是 verifier。
```

### 8.1 requirement.md

内容：

```txt
原始需求
澄清问题
用户回答
需求摘要
明确做什么
明确不做什么
验收标准
```

### 8.2 dsl.json

职责：

```txt
Skill matching
Context selection
Plan generation
Change audit
Verifier selection
Replay dependency
```

P0 DSL 是半强约束，不是自然语言备注。

最小结构：

```json
{
  "schemaVersion": "vela.dsl.v1",
  "intent": "frontend.display_derived_field",
  "entity": "Article",
  "layers": ["frontend"],
  "surfaces": [
    {
      "kind": "article_detail",
      "route": "/article/:slug",
      "componentHint": "Article"
    }
  ],
  "fields": [
    {
      "name": "wordCount",
      "source": "derived:Article.body"
    },
    {
      "name": "readingMinutes",
      "source": "derived:Article.body"
    }
  ],
  "constraints": {
    "backendChange": false,
    "persistence": false,
    "fakeDataAllowed": false
  },
  "acceptanceCriteria": [
    "正文下方展示字数",
    "展示预计阅读时间",
    "正文为空时不破版"
  ],
  "verify": {
    "commands": ["npm run test", "npm run build -w frontend"]
  }
}
```

### 8.3 context-manifest.json

内容：

```json
{
  "schemaVersion": "vela.context.v1",
  "repo": "conduit",
  "baseSha": "...",
  "files": [
    {
      "path": "frontend/src/...",
      "role": "article_detail",
      "reason": "renders Article.body",
      "sha": "...",
      "selectedBy": "skill:frontend-display-derived-field",
      "confidence": 0.9
    }
  ],
  "rejectedCandidates": [
    {
      "path": "backend/controllers/articles.js",
      "reason": "backendChange=false"
    }
  ],
  "missingEvidence": [],
  "unknowns": []
}
```

### 8.4 delivery-plan.md

参考 Oh My OpenAgent / Prometheus 的启发，但压缩为 Vela 单执行 Agent 计划。

必须包含：

```txt
目标
涉及文件
执行步骤
不做事项
验证命令
风险点
```

### 8.5 opencode-execution.json

这是交给 OpenCode 的完整任务包。

内容：

```json
{
  "taskId": "...",
  "worktreePath": "...",
  "requirementArtifact": "...",
  "dslArtifact": "...",
  "contextManifest": "...",
  "planArtifact": "...",
  "skillPolicy": {
    "allowedFileGlobs": [],
    "forbiddenFileGlobs": [],
    "maxFilesChanged": 4
  },
  "instructions": "Implement only the approved plan. Do not change forbidden files. Run suggested verification if safe."
}
```

### 8.6 change-artifact.json

内容：

```txt
baseSha
headSha
filesChanged
diff summary
skill policy result
forbidden files touched
risk flags
audit status
```

### 8.7 verify-report.json

内容：

```txt
commands
cwd
exitCode
durationMs
stdout/stderr summary
status
failedReason
```

---

## 9. Task 状态机

P0 状态：

```txt
created
clarifying
requirement_ready
dsl_ready
skill_matched
context_ready
plan_ready
waiting_user
executing
waiting_permission
diff_ready
auditing
audit_passed
verifying
verified
pr_ready
pr_created
failed
cancelled
```

典型流：

```txt
created
-> clarifying
-> requirement_ready
-> dsl_ready
-> skill_matched
-> context_ready
-> plan_ready
-> waiting_user
-> executing
-> diff_ready
-> auditing
-> audit_passed
-> verifying
-> verified
-> pr_ready
-> pr_created
```

`waiting_permission` 可以在 `executing` 中间插入多次。

---

## 10. OpenCode 执行与权限桥

### 10.1 执行方式

P0 默认采用 shared attach-first OpenCode server。

原因：

```txt
OpenCode serve 本身不绑定启动 cwd，而是按请求的 directory / workspace 路由 instance。
一个 Vela Task 一个 worktree + 一个 OpenCode primary session。
多个 task 可以复用同一个 loopback OpenCode server，通过 x-opencode-directory 或 ?directory 绑定 worktree。
这样复用 OpenCode 原生 InstanceStore / ScopedCache / event / permission 语义，避免为每个 task 重复启动 server。
```

per-task OpenCode server 保留为强隔离 fallback / debug mode，不作为 P0 默认路径。

开发环境必须考虑 Retinue 也可能在本机管理 OpenCode server：

```txt
Vela 默认 attach-first：如果 VELA_OPENCODE_SERVER_URL 存在，只 attach，不接管生命周期。
managed server 只在显式启用或 attach 不可用时启动。
managed server 使用 Vela 自己的 state/discovery/lock，避免误杀 Retinue 管理的 server。
不假设 4096 一定属于 Vela；端口占用时按 Vela 配置的 fallback range 探测。
只绑定 loopback，非 loopback 需要显式配置。
```

shared server 必须由 Vela adapter 补两层边界：

```txt
directory guard:
  所有 x-opencode-directory / ?directory 必须等于 runtime binding 中登记的 task worktree path，
  且该 worktree path 必须位于 VELA_WORKTREE_ROOT 下。

session guard:
  所有 session/message/diff/abort/permission 操作必须先通过 Vela runtime binding 解析，
  taskId -> worktreePath -> primarySession raw ref 一致后才允许调用 OpenCode。
  前端和 API 请求不得提交 raw OpenCode sessionID / permissionID 作为产品状态。
```

Vela 后端为每个 Task：

```txt
1. 创建 worktree
2. attach 或按需启动 OpenCode server
3. 所有 OpenCode 请求都绑定 task worktree directory
4. 读取 OpenCode /agent metadata
5. 创建或绑定一个 OpenCode primary session
6. context / planning / execution 都作为同一个 primary session 的阶段消息推进
7. primary session 可按 Vela stage policy 调用 OpenCode 原生 read-only subagent / Task-tool activity
8. 根据 primary session、agent metadata、subagent policy 和 Vela stage policy 派生 permission
9. 向 primary session 发送 stage prompt / schema / execution packet
10. 监听 event / session messages
11. 转换为 Vela TaskEvent
12. 执行结束后读取 OpenCode diff
```

OpenCode 可观测性必须进入 Vela 证据链：

```txt
opencodeSessionId
opencodeServerVersion
worktreePath
executionId
primarySessionId
subagent activity raw refs
message/tool summaries
permission request summaries
diff collection timestamp
```

这些信息用于审计和答辩，但不作为前端产品控制状态。Vela 产品层只暴露 task/run/artifact/permission 的 Vela ID；OpenCode session/permission/message ID 只能作为后端 raw ref。

### 10.2 权限策略

P0 目标：

```txt
yolo accept edits
safe commands auto-run
dangerous commands ask
clearly forbidden commands deny
```

重要边界：

```txt
只读不是 prompt 约定。
只读必须由 OpenCode 原生 permission / subagent policy 保证。
```

Vela 复用 Retinue 对 OpenCode server / permission / lifecycle 的工程经验，但不复用 Retinue 的产品拓扑。

```txt
Retinue 是 Codex 调 OpenCode 子代理的产品；Vela 不是。
Vela 一个 task 绑定一个 OpenCode primary session。
primary session 是任务事实源，可在内部按 OpenCode 原生 Task/subagent 语义做探索、规划、交叉验证。
不要为了只读探索随意创建脱离 primary session lineage 的裸 OpenCode session。
根据 primary session permission、primary agent permission、requested child agent permission 派生权限，再叠加 Vela stage policy 收窄。
```

Context / Planning subagent activity：

```txt
allow: read / glob / grep / list / lsp
allow optional readonly_git bash: pwd, git status, targeted git diff, git show metadata, git ls-files
deny: edit / write / patch / apply_patch
deny: task unless Vela 显式设计 nested topology
deny: todowrite unless child agent 和 Vela stage policy 都允许
deny: external_directory / doom_loop / interactive question
deny: arbitrary bash
```

Execution primary-session activity：

```txt
allow: task worktree 内按 ExecutionContract 编辑
allow/ask: test/build/status commands
ask/deny: external writes, network-sensitive commands, destructive commands, git commit/push
deny by default: nested task / external_directory / doom_loop
```

Prompt 中可以重复只读约束，但只是 defense-in-depth。真正边界是 OpenCode permission / subagent policy。

初始建议：

```txt
edit: allow inside task worktree
read: allow, .env denied by OpenCode defaults
external_directory: ask/deny
webfetch/websearch: ask
task: deny
skill: deny unless Vela explicitly provides OpenCode-side skill
bash:
  pnpm test/build/lint: allow
  npm test/build/lint: allow
  git status/diff/log/show: allow
  git commit: ask or Vela-owned only
  git push: deny
  rm/sudo/chmod/chown/curl/wget: ask or deny depending policy
```

最终危险命令表后续单独设计。

### 10.3 Permission bridge

OpenCode permission request 转换成 Vela：

```ts
type PermissionRequest = {
  id: string;
  taskId: string;
  opencodeSessionId: string;
  opencodePermissionId: string;
  tool: string;
  inputSummary: string;
  riskLevel: "low" | "medium" | "high";
  reason: string;
  suggestedResponses: Array<"once" | "always" | "reject">;
  createdAt: string;
};
```

前端展示后，用户选择：

```txt
approve once
approve always for suggested pattern
reject
```

后端再调用 OpenCode permission response API。

OpenCode classic P0 permission API：

```txt
GET  /permission
POST /permission/:requestID/reply
reply: once | always | reject
```

---

## 11. Steering 与打断边界

### 11.1 澄清阶段

完全由 Vela chat 处理。

用户输入会更新：

```txt
requirement.md
dsl.json
delivery-plan.md
```

下游 artifacts 自动标记 stale。

### 11.2 执行阶段

用户不直接和 OpenCode 裸聊。

更准确地说：用户不直接连接 raw OpenCode server，但执行中的文本输入是 OpenCode steering。

执行阶段有两个入口：

```txt
按钮控制：
  Abort
  Retry
  Run Verify
  Approve / Reject Permission

文本 steering：
  Vela-governed OpenCode steering input
```

执行期文本默认处理：

```txt
记录 Vela steering event
原样转发给 active OpenCode session
由 OpenCode 在当前受控 session / worktree / permission policy 下处理
```

Vela 只拦截结构化控制：

```txt
Stop / Abort:
  调 OpenCode abort API

Permission approve / reject:
  调 OpenCode permission reply API

Run Verify:
  调 Vela Verifier，不让 OpenCode 自述替代验证报告

Retry:
  创建新的 Vela execution_run
```

如果用户在执行期提出已确认 requirement / plan 的变更，P0 不静默改写当前执行。推荐行为：

```txt
提示用户 Stop 当前 execution 后回到 requirement / plan 阶段
保留当前 execution logs / diff
标记下游 artifacts stale
```

### 11.3 测试后回流

OpenCode 可以尝试跑测试，但最终可信验证由 Vela Verifier 重新跑。

原因：

```txt
评审需要看到 Vela 的 verify-report，不是 OpenCode 自述。
```

---

## 12. 断点重放

P0 做轻量 replay，不做完整事件溯源 UI。

Artifact dependency：

```txt
requirement.md
  -> dsl.json
  -> skill-match.json
  -> context-manifest.json
  -> delivery-plan.md
  -> opencode-execution.json
  -> change-artifact.json
  -> verify-report.json
  -> pr-artifact.json
```

Replay points：

```txt
Replay from requirement:
  用户修改澄清文档
  invalidates all downstream artifacts

Replay from plan:
  保留 requirement/dsl/skill
  重建 context/plan/execution

Replay execution:
  保留 requirement/dsl/context/plan
  创建新 worktree 或 reset task worktree
  新建 OpenCode session

Replay verify:
  保留 diff/change artifact
  只重跑 verifier
```

每个 artifact 记录：

```txt
version
sourceArtifactVersions
status: current | stale | superseded
```

P0 明确不绑定 OpenCode fork/revert 语义。

```txt
OpenCode session fork/revert 是可选优化，不进入 P0。
OpenCode experimental workspace session-restore 是可选优化，不进入 P0。
P0 replay 以 Vela artifact graph 为准：
  new worktree
  new OpenCode session
  new execution artifact
```

这样 Vela 的断点重放不会被 OpenCode 内部 session 模型锁死。

P0 最低要求不是完整断点重放，而是：

```txt
execution 可 abort
execution 可 retry
verify 可 rerun
diff/log/message/permission events 可追溯
artifact stale 状态明确
```

---

## 13. 可观测性

P0 轻量可观测性必须有。

Vela-level metrics：

```txt
stage start/end/duration
model calls tokens/latency/cost
artifact version changes
replay count
permission requests and decisions
verifier command durations
failure reasons
```

OpenCode-level telemetry：

```txt
server url / version
session id
message ids
tool call summaries
permission ids
command logs
diff summary
execution duration
```

OpenCode 错误必须在 adapter 边界翻译：

```txt
provider/rate limit/session expired -> failed(retryable=true)
permission rejected -> blocked_permission or failed(retryable=true)
tool error -> failed(retryable depends on tool)
timeout -> failed(retryable=true)
unknown -> failed(retryable=false until classified)
```

用户侧文案展示 Vela 任务状态，不直接暴露 OpenCode 内部错误名，除非在 Logs/Raw 视图中查看。

存储方式：

```txt
task_events table:
  id
  taskId
  type
  stage
  summary
  payload
  rawPayload
  createdAt
```

前端先展示 timeline 和 artifact status，P1 再做成本/时延面板。

---

## 14. P0 端到端演示链路

主链路：

```txt
文章详情页新增字数统计 + 预计阅读时间
```

原因：

```txt
纯前端
上下文小
不涉及数据库
适合 Skill slot 澄清
适合展示 DSL / Context / Change Artifact / Verify
可在合理时间内现场演示
```

演示流：

```txt
1. 首页输入：“文章详情页展示字数统计和预计阅读时间”
2. Clarifier 询问统计位置/阅读速度/无正文展示策略
3. 用户回答
4. Vela 生成 requirement.md
5. Vela 生成 dsl.json
6. Vela 匹配 frontend-display-derived-field
7. Vela 定位 Conduit 文章详情相关文件
8. Vela 生成 delivery-plan.md
9. 用户确认计划
10. Vela 创建 worktree and OpenCode session
11. OpenCode 执行代码修改
12. 如有危险命令，前端审批
13. Vela 读取 diff，生成 change-artifact.json
14. Vela Verifier 跑测试/构建
15. 通过后显示 Create PR
16. 用户点击创建 PR
```

备用链路：

```txt
Popular Tags 侧边栏前 5 个打标
```

P1 冲分链路：

```txt
Article 加 coverImage 字段
```

### 14.1 Conduit 实仓事实

当前本机真实试验田由环境变量指定，默认建议：

```txt
VELA_SANDBOX_REPO_PATH=../conduit-realworld-example-app
VELA_WORKTREE_ROOT= # optional; defaults to ./.vela-worktrees
origin/upstream 以目标仓库 git remote 为准
```

已确认 scripts：

```txt
root:
  npm run test
  npm run build -w frontend
  npm run dev
  npm run start

frontend:
  npm run build
  npm run dev
  npm run preview

backend:
  npm run dev
  npm run start
  npm run sqlz
```

未发现 lint script。P0 verifier 不展示虚假的 lint 绿勾。

P0 verifier 默认：

```txt
npm run test
npm run build -w frontend
```

主演示上下文：

```txt
frontend/src/routes/Article/Article.jsx
frontend/src/components/ArticleTags/ArticleTags.jsx
frontend/src/components/ArticleMeta/ArticleMeta.jsx
frontend/src/components/ArticleAuthorButtons/ArticleAuthorButtons.jsx
```

备用演示上下文：

```txt
frontend/src/components/PopularTags/PopularTags.jsx
frontend/src/components/PopularTags/TagButton.jsx
frontend/src/services/getTags.js
```

---

## 15. API 草案

Task：

```txt
POST   /api/tasks
GET    /api/tasks
GET    /api/tasks/:id
GET    /api/tasks/:id/events
POST   /api/tasks/:id/messages
POST   /api/tasks/:id/confirm-requirement
POST   /api/tasks/:id/approve-plan
POST   /api/tasks/:id/replay
POST   /api/tasks/:id/cancel
POST   /api/tasks/:id/retry
```

Artifacts：

```txt
GET    /api/tasks/:id/artifacts
GET    /api/tasks/:id/artifacts/:kind
POST   /api/tasks/:id/artifacts/:kind/accept
```

Execution：

```txt
POST   /api/tasks/:id/execute
POST   /api/tasks/:id/permissions/:permissionId/respond
GET    /api/tasks/:id/diff
GET    /api/tasks/:id/logs
POST   /api/tasks/:id/verify
POST   /api/tasks/:id/pr
```

Server-sent events：

```txt
GET    /api/tasks/:id/stream
```

---

## 16. P0 里程碑

### Phase 0.5：轮子边界 spike

这一步必须先做，控制在半天内。目标是锁定基础设施边界，不写业务功能。

```txt
OpenCode Runner spike:
  attach-first shared server lifecycle
  managed server fallback and cleanup
  create session
  prompt_async
  event SSE shape
  permission request/response
  session diff
  abort/cleanup
  directory/worktree binding

Conduit verifier spike:
  npm run test
  npm run build -w frontend
  记录耗时、失败点、是否需要 fixture/env

Storage spike:
  Drizzle + better-sqlite3
  tasks / task_events / artifacts / model_calls / permission_requests

PR spike:
  Octokit pull request creation
  token only in backend env
```

Phase 0.5 产出：

```txt
docs/spikes/opencode-runner.md
docs/spikes/conduit-verifier.md
docs/spikes/storage.md
docs/spikes/pr.md
```

当前 spike 结论：

```txt
OpenCode Runner:
  P0 使用 shared attach-first OpenCode server，一个 Vela task 绑定一个 worktree 和一个 OpenCode primary session。
  per-task opencode serve 只作为 fallback/debug 隔离模式。
  已确认 server / SDK API 足够支撑 session、prompt_async、SSE、permission response、diff、abort。
  仍需 live probe 确认 permission 阻塞/恢复、SSE event shape、managed fallback cleanup 和大 diff 行为。

Conduit verifier:
  真实命令是 npm run test 与 npm run build -w frontend。
  当前试验田没有 node_modules，首次验证前需要安装依赖。
  没有 lint/typecheck script，不伪造质量门禁。

Storage:
  P0 采用 Drizzle + better-sqlite3。
  task_events / artifacts / execution_runs / permission_requests 是首批核心表。
  better-sqlite3 native 安装失败时，sql.js 是应急 fallback。

PR:
  P0 采用后端 Octokit。
  GitHub token 只在后端环境变量中出现。
  前端只调用 Vela API 并展示 PR URL。
```

### Phase 1：项目初始化

```txt
pnpm workspace
apps/web Vite React shell
apps/api Node service
SQLite storage
basic task/event/artifact schema
beads / Serena 作为开发辅助初始化，不阻塞 P0 主链路
```

### Phase 2：Codex Web-like 前端

```txt
首页单输入框
任务页 transcript-first 布局
底部 steering/stop 输入框
运行中 OpenCode-derived 执行流
inline permission cards
完成后自动打开 resizable Diff/Logs side panel
右上角 Create PR
```

### Phase 3：需求编排

```txt
Skill registry
OpenCode primary session clarification workflow
requirement.md
dsl.json
primary session plan workflow
context-manifest.json
delivery-plan.md
```

### Phase 4：OpenCode execution

```txt
worktree runner
OpenCodeRunner adapter
session creation
execution packet
event bridge
permission bridge
diff collection
```

### Phase 5：交付闭环

```txt
Change Artifact
Verifier
PR creation
README
demo script
AI usage log
```

---

## 17. 非目标

P0 不做：

```txt
parallel multi-agent execution
OpenCode team mode
多 Agent 结果比较
容器集群
完整成本监控仪表盘
复杂历史需求召回
跨栈自动类型生成
完整事件溯源编辑器
前端直接耦合 OpenCode API
```

P0 保留扩展口：

```txt
OpenCodeRunner adapter can be replaced
Task artifacts are versioned
Replay points are explicit
Skill schema supports fullstack
Task event payload supports raw OpenCode events
```

---

## 18. 最大风险与对策

### 风险 1：被评为 OpenCode 套壳

对策：

```txt
Vela 不复刻 TUI，也不把前端直连 raw OpenCode server。
Vela 给一个 OpenCode primary session 注入 Skill / workflow / artifact gate / permission policy。
Vela 将 OpenCode 的提问、task 子代理、权限、工具调用、diff、日志映射成可审查的 PM-to-PR 产品协议。
Vela 独立执行 audit / verify / PR gate，避免只相信 OpenCode 自述。
```

### 风险 2：不满足 Agent 分层

对策：

```txt
明确三层：
Agent = 一个 Vela task 绑定的 OpenCode primary session。
Skill = 版本化工作流能力包，包含说明、澄清槽位、上下文提示、变更策略和验证策略。
Orchestrator = Vela control plane，负责 session/worktree 绑定、artifact gate、权限、停止、steering、验证和 PR。

Workflow phase 是产品状态和门控，不是 Vela 自研的独立 agent runtime。
```

### 风险 3：前端耦合 OpenCode 导致返工

对策：

```txt
前端只用 Vela protocol。
OpenCode types 不出 adapter。
```

### 风险 4：模型澄清自由发挥导致不可控

对策：

```txt
Skill slot 驱动澄清。
模型只负责表达和补充，不决定核心字段。
```

### 风险 5：OpenCode 执行越界

对策：

```txt
worktree 隔离。
OpenCode permission policy。
Skill changePolicy audit。
Vela Verifier 独立验证。
```

### 风险 6：现场演示不稳定

对策：

```txt
P0 选择 L1 纯前端链路。
准备备用 Popular Tags 链路。
保留 replay execution。
OpenCode 失败时可从 plan 重新执行。
```

### 风险 7：逻辑 Agent 被认为不真实

对策：

```txt
每个逻辑 Agent 都有代码入口、schema、artifact 写入和单元测试。
LLM 只承担语言和推理填充，不能替代 Skill matching / validation / audit / verifier。
```

### 风险 8：OpenCode session 状态污染 Vela 领域模型

对策：

```txt
OpenCodeRunner 返回 Vela ExecutionEvent。
OpenCode 原始 session/message/part/permission 对象只存 rawPayload/rawRef。
Replay 以 TaskIntent + artifacts 为准，不恢复 OpenCode session。
```

---

## 19. 当前待后续细化

这些不阻塞项目初始化，但需要单独设计：

```txt
危险命令 allow/ask/deny 详细表
```

已经收敛的 P0 决策：

```txt
Conduit fork/layout、Verifier 真实命令、PR 机制必须在 Phase 1 固化。
P0 replay 使用新 worktree + 新 OpenCode session，不依赖 OpenCode fork/revert。
前端不直连 OpenCode API。
```

---

## 20. 最终原则

```txt
Codex Web-like UX.
Vela-owned delivery protocol.
OpenCode-backed code execution.
Skill-driven clarification.
Artifact-gated workflow.
Real Conduit PR.
```

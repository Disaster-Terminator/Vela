# Vela

Vela is a Codex Web-like PM-to-PR delivery system.

The core product boundary is:

```txt
Vela owns the delivery protocol.
OpenCode owns the primary task session and runtime shell.
```

P0 is a single execution-agent workflow with multi-stage logical agents:

```txt
Clarifier -> Planner -> Context Locator -> Coder(OpenCode) -> Auditor -> Verifier -> PR
```

## Locked P0 Infrastructure

```txt
API: Fastify
Schema: Zod
Storage: Drizzle + better-sqlite3
Workflow: Vela-owned reducer/orchestrator
Execution: backend-only OpenCode SDK/server adapter
Repo isolation: git worktree per task
PR: backend Octokit
Frontend: Vela-owned Codex Web-like shell with public OSS primitives
```

OpenCode raw server/session refs are not product state. Frontend code uses Vela
API gates for task lifecycle, artifact state, verification, PR handoff, and
protected shell entry; it never stores GitHub tokens.

## Artifact Boundary

Artifact has two layers:

```txt
OpenCode primary session produces readable task documents.
Vela indexes, versions, gates, verifies, and hands off those artifacts.
```

Planning may write only task-scoped session documents under
`.vela/tasks/<taskId>/`:

```txt
.vela/tasks/<taskId>/plan.md
.vela/tasks/<taskId>/context.md
.vela/tasks/<taskId>/questions.md
.vela/tasks/<taskId>/evidence.md
```

These files are OMO/Superpowers-style working artifacts for humans and the next
stage of the same OpenCode session. They are not product source changes, so the
execution dirty check and change audit exclude `.vela/tasks/**`. Vela's durable
checkpoint remains the versioned artifact record chain:
`requirement -> dsl -> skill_match -> context_manifest -> delivery_plan ->
opencode_execution -> change_artifact -> verify_report -> pr_artifact`.

The OpenCode shell can consume `GET /api/tasks/:id/artifact-gates` to show the
current gates without inventing another planner/runtime context.

## Workspace

Phase 1 uses a pnpm monorepo:

```txt
apps/api
apps/web
packages/core
packages/storage
packages/dsl
packages/skills
packages/orchestrator
packages/model-adapter
packages/opencode-runner
packages/repo-runner
packages/verifier
packages/artifacts
packages/pr
```

Setup and verification:

```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm run test
```

本地联调启动：

```bash
# 默认启动 runtime API + Web。Web 固定使用 http://127.0.0.1:5173。
# 启动脚本会读取仓库根目录的本地 .env，并把 Vite 代理自动指向同一个 runtime API。
pnpm dev
```

第一次联调前，本地 `.env` 至少需要这些非敏感配置：

```txt
VELA_SANDBOX_REPO_PATH=../conduit-realworld-example-app
VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096
VELA_OPENCODE_PROFILE_ROOT=.vela/opencode
VELA_OPENCODE_MODEL=litellm-cloud/doubao-seed-2.0-lite
VELA_OPENCODE_FALLBACK_MODEL=volcano/doubao-seed-2.0-lite
VELA_GITHUB_PR_PROVIDER=gh
```

`.env` 是本机文件，已被 `.gitignore` 排除；不要把 API key 写进
`.env.example`。`VELA_GITHUB_PR_PROVIDER=gh` 表示创建 PR 时复用本机
GitHub CLI/OAuth 凭据，不需要在 Vela 里保存 GitHub token。

Vela 启动的 OpenCode server 默认使用仓库内 `.vela/opencode` 作为独立
OpenCode profile，并设置独立的 XDG config/data/state/cache。这样任务运行态
不会读取或污染用户自己的 `~/.config/opencode`。模型配置使用 OpenCode 原生
`provider/model` 引用：优先模型写在 `VELA_OPENCODE_MODEL`，当该 provider
请求失败时会重试 `VELA_OPENCODE_FALLBACK_MODEL`。provider API key 应写入
Vela 自己的 OpenCode profile secret file，不要放进前端 env 或提交文件。

本机第一次联调可用一次性同步脚本从已有 OpenCode profile 复制 provider
模板，并把当前轮换后的上游 key 写入 Vela profile：

```bash
node scripts/sync-opencode-profile.mjs \
  --source-config-dir <host-opencode-config-dir> \
  --authority-env <local-authority-env-file> \
  --authority-env-key <source-key-name> \
  --providers litellm-cloud,volcano \
  --direct-provider volcano \
  --default-model litellm-cloud/doubao-seed-2.0-lite \
  --fallback-model volcano/doubao-seed-2.0-lite \
  --host-config-dir <host-opencode-config-dir>
```

这个脚本是一次性 bootstrap/轮换工具；Vela 运行时不会持久引用
`--authority-env` 或 `--authority-env-key`，也不会把这些 source-only 名称写入
OpenCode config。

`pnpm dev`/`dev:runtime --web` 会同时启动 Vela Web、runtime API、OpenCode
server，并默认启动 Vela 内置的 vendored OpenCode app shell。Vela task
运行态会跳到这个 OpenCode shell，而不是旧版自研运行控制台。产品入口仍然是
Vela Home（默认 `http://127.0.0.1:5173`）；OpenCode app 端口（默认
`5174`）只作为任务详情运行态，由创建任务后的受保护路由打开，不应直接当主页使用。

如果默认端口被占用，显式指定 API/Web/OpenCode shell 端口：

```bash
pnpm run dev:runtime -- --repo ../conduit-realworld-example-app --opencode http://127.0.0.1:4096 --port 8792 --web --web-port 5175 --opencode-app-port 5176
```

多终端模式仍然支持，但 API 进程必须暴露 OpenCode shell URL，Web 代理必须
指向这个 runtime API；否则 Web 会连到错误的 chat-only API，历史任务会缺少
runtime binding。

```bash
# terminal 1: runtime-required API
pnpm run dev:runtime -- --repo /path/to/conduit-realworld-example-app --opencode http://127.0.0.1:4096 --opencode-app-port 5174

# terminal 2: vendored OpenCode app shell
pnpm --filter @vela/opencode-shell exec vite --host 127.0.0.1 --port 5174

# terminal 3: Vite proxy must match terminal 1 API port
VELA_API_PROXY_TARGET=http://127.0.0.1:8787 pnpm --filter @vela/web dev
```

联调时优先看 `http://127.0.0.1:5173/api/runtime/status`。返回
`"mode":"full_runtime"` 才能创建可执行任务；如果是 404、`chat_only` 或
`misconfigured`，说明当前 Web 没有连到 runtime API，先重启为上面的
`pnpm dev` 或显式端口命令。

`dev:runtime` starts the API in runtime-required mode. If the sandbox repo or
OpenCode server is missing, task creation fails before a stuck task can be
created. It sets `VELA_PROJECT_ROOT` so relative `VELA_WORKTREE_ROOT` values stay
under the Vela workspace even though the API package script runs from
`apps/api`.

P0 API acceptance command:

```bash
pnpm run accept:p0
```

Required environment:

```txt
VELA_SANDBOX_REPO_PATH=/path/to/conduit-realworld-example-app
VELA_WORKTREE_ROOT=.vela/worktrees
VELA_ACCEPTANCE_PREPARE_COMMAND="npm install"
```

Relative `VELA_WORKTREE_ROOT` values resolve from `VELA_PROJECT_ROOT` when set,
otherwise from pnpm's invocation directory (`INIT_CWD`). This keeps the managed
worktrees under the Vela workspace even when a filtered package script runs from
`apps/api`.

The command exercises the product API chain and prints task id, artifact chain,
diff files, verifier status, log count, and PR status/URL. Until the real
OpenCode execution adapter is wired into the API process, local dry-run
acceptance can be run with `VELA_ACCEPTANCE_FAKE_EXECUTION=1` and
`VELA_ACCEPTANCE_FAKE_PR=1`; without an execution adapter it fails explicitly
instead of pretending the task completed.

To drive the already-running dev API so the same task remains visible in the
web UI, use the live smoke helper:

```bash
pnpm run smoke:p0-live -- --api http://127.0.0.1:8787 --create-pr
```

This calls the public HTTP API (`create -> clarify -> accept plan -> run -> PR`)
instead of spinning up an in-memory app. If the API was started without a
runtime binding, it fails before answering clarification with the missing
environment variables instead of leaving the task stuck.

By default it creates a fresh smoke task and waits up to 15 minutes. To advance
an existing task, pass `--task <id> --force-existing-task`; without the force
flag it will refuse to mutate an existing task after inspection.

如果 smoke 输出了 `taskId`，可以对同一个 5173 页面跑 live 前端检查：

```bash
VELA_LIVE_P0_TASK_ID=<taskId> \
VELA_LIVE_P0_PR_URL=<pr-url-if-created> \
VELA_WEB_BASE_URL=http://127.0.0.1:5173 \
pnpm --filter @vela/web e2e -- live-p0.spec.ts
```

这个检查会确认完成态页面有 Summary、Testing、Diff、Logs、Verify 和 PR
入口，并且右上角 PR 按钮显示真实 PR 编号。

如果只想验证前端是否能消费真实 runtime 阻塞事件，而不是跑完整
PM-to-PR，可以用 live blocking smoke。它会通过当前 API 创建两个
runtime task，并注入 OpenCode 形态的 `question.asked` 和
`permission.asked` 事件，然后打印可直接在 5173 打开的任务 URL：

```bash
pnpm run smoke:blocking-live -- --api http://127.0.0.1:8787 --web http://127.0.0.1:5173
```

命令成功后，用输出里的 `question.url` 和 `permission.url` 检查：
提问/提权卡片应该阻塞底部聊天框，且页面不能退回历史任务或 mock
占位事件。这个 smoke 只验证事件映射和前端阻塞态，不代表完整执行已到
PR。

OpenCode shared-server live probe:

```bash
pnpm --filter @vela/opencode-runner build
VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096 \
pnpm --filter @vela/opencode-runner probe:live
```

The probe creates a throwaway repo with two worktrees, attaches to the configured
OpenCode server, checks `?directory` and `x-opencode-directory` routing, creates
isolated sessions, sends a real `prompt_async`, samples directory-scoped SSE
events, triggers and replies to native OpenCode question and permission
requests, exercises status/diff/abort/dispose, and never stops an attached
server. Strict mode can require both interactive probes to succeed:

```bash
VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096 \
VELA_OPENCODE_PROBE_REQUIRE_QUESTION=1 \
VELA_OPENCODE_PROBE_REQUIRE_PERMISSION=1 \
pnpm --filter @vela/opencode-runner probe:live
```

If no `VELA_OPENCODE_SERVER_URL` is provided, it starts and owns a managed
fallback server for the probe only.

## Phase 0.5 Spikes

Boundary spike results are documented in:

```txt
docs/spikes/design-freeze.md
docs/spikes/backend-start-gate.md
docs/spikes/runtime-orchestrator-boundary.md
docs/spikes/context-agent-boundary.md
docs/spikes/opencode-control-surface.md
docs/spikes/opencode-runner.md
docs/spikes/conduit-verifier.md
docs/spikes/storage.md
docs/spikes/pr.md
docs/spikes/frontend-task-page.md
docs/spikes/skill-package-boundary.md
```

Key conclusions:

```txt
Design Freeze: P0 architecture is frozen; remaining blocker is implementation evidence, not architecture.
OpenCode Runner: shared attach-first server in P0; per-task opencode serve is fallback/debug only.
Runtime Boundary: OpenCode raw refs and directories are resolved from Vela runtime binding, never from frontend/API input.
Conduit Verifier: npm run test and npm run build -w frontend; no fake lint gate.
Storage: Drizzle + better-sqlite3; sql.js fallback if native install blocks demo.
PR: backend Octokit; token only in backend env.
Skill Package Boundary: a Vela skill is schema-backed, not prompt-only or
schema-only; `contract.json` drives Vela orchestration while `SKILL.md` carries
OpenCode-compatible runtime instructions.
```

## Planning Docs

The canonical plan is `plan.md`.

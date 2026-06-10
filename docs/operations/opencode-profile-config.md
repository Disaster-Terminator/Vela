# Vela OpenCode Profile 配置

## 边界

Vela 拥有隔离的 OpenCode profile root 和运行时生命周期。OpenCode 拥有该 profile 内的 provider、model、credential 格式和 session 语义。

Vela 只把工作流配置写成 OpenCode 原生能力：

- agents
- commands
- permissions
- plugins
- provider / model 元数据

如果一个工作流规则可以表达为 OpenCode agent、command、permission 或 plugin 行为，就优先放在那里，而不是塞进 Vela API 拼接的 prompt 包。

```txt
Vela:
  .opencode/vela profile root
  managed / attached OpenCode server lifecycle
  task -> worktree -> OpenCode session binding
  generated agents, commands, permissions, plugins
  verification and PR gates

OpenCode:
  opencode.json
  custom agents and commands
  plugin hook execution
  provider/model definitions
  apiKey references such as {env:...} and {file:...}
  provider connection and custom provider UI
```

不要新增 Vela 专属 provider credential 格式。只要 OpenCode 的 `opencode.json` 能表达，就沿用 OpenCode 的格式。

## 本地路径含义

Vela 把几类路径分开处理：

```txt
velaRuntimeRoot      Vela API 数据库和控制状态文件
taskWorktreeRoot     任务仓库 checkout，用作 OpenCode cwd
taskArtifactRoot     agent 产物根；任务内稳定产物仍是 cwd-relative .vela/*
opencodeProfileRoot  OpenCode XDG config/data/state/cache
liveRunRoot          live 验收运行证据
```

Agent 面向的产物合约只使用工作树相对路径：

```txt
.vela/plan.md
.vela/pr.md
```

不要让 Agent 读写 worktree 内部的嵌套 `.vela/tasks/<taskId>/...` 路径。任务 ID 已经由 Vela task binding 和 OpenCode cwd 表达。

`pnpm run dev:runtime` 会调用 `buildVelaOpenCodeProfileEnv()`，把 Vela 启动的 OpenCode 进程重定向到隔离 profile：

```txt
VELA_OPENCODE_PROFILE_ROOT=.opencode/vela
XDG_CONFIG_HOME=.opencode/vela/xdg/config
XDG_DATA_HOME=.opencode/vela/xdg/data
XDG_STATE_HOME=.opencode/vela/xdg/state
XDG_CACHE_HOME=.opencode/vela/xdg/cache
OPENCODE_CONFIG_DIR=.opencode/vela/xdg/config/opencode
OPENCODE_DISABLE_PROJECT_CONFIG=true
```

默认 provider 配置文件是：

```txt
.opencode/vela/xdg/config/opencode/opencode.json
```

`{file:...}` 形式的 provider key file 相对于这个 OpenCode config 目录解析，除非 OpenCode 收到的是绝对路径。

## fresh clone 恢复

fresh clone 后，推荐路径是：

```bash
pnpm install --frozen-lockfile
cp .env.example .env
pnpm run opencode:sync-env
pnpm run opencode:doctor
pnpm run smoke:dev-runtime:start -- --timeout-ms 60000
```

`.env` 中至少需要设置：

```txt
VELA_SANDBOX_REPO_PATH
VELA_OPENCODE_PROVIDER
VELA_LITELLM_BASE_URL
VELA_LITELLM_API_KEY
VELA_OPENCODE_MODEL
VELA_OPENCODE_MODELS
```

`pnpm run opencode:sync-env` 是公开仓库内唯一的 fresh-clone profile 生成入口。它会读取 `.env`，生成 Vela-owned OpenCode profile，并把 provider key 写成 profile 内的本地 key file。`opencode.json` 只保存 `{file:...}` 引用，不保存明文 key。

如果 `packages/core/dist` 或 `packages/opencode-runner/dist` 不存在，生成脚本会先执行最小构建，再写入 workflow agents/plugins/skills。

## 模型配置规则

Vela 不维护模型 fallback chain，也不读取其他产品或个人机器上的模型环境变量作为隐式默认值。

模型来源只有两类：

1. `opencode.json` 中的 `model` 字段。
2. 显式设置的 `VELA_OPENCODE_MODEL` runtime override。

`pnpm run opencode:sync-env` 生成 fresh profile 时要求 `.env` 中存在 `VELA_OPENCODE_MODEL`。生成完成后，该模型会写入 `.opencode/vela/xdg/config/opencode/opencode.json`。

运行时如果继续保留 `VELA_OPENCODE_MODEL`，它是显式覆盖；如果移除该变量，则 Vela API 会读取 profile 里的 `opencode.json` model。浏览器内模型选择只应该作为当前 shell 的用户操作，不应该被 Vela 当作任务默认模型。

## 诊断

只读检查当前 profile：

```bash
pnpm run opencode:doctor
```

doctor 会输出：

- profile path
- config path
- provider IDs
- model IDs
- base URLs
- key file 指纹
- 是否存在浏览器模型选择风险

doctor 不能默认生成或刷新 profile，也不能输出完整密钥。

显式刷新 Vela workflow 文件：

```bash
pnpm run opencode:refresh -- --skip-dispose
```

## 开发 Shell UI

Vela task shell 默认以 `OPENCODE_CHANNEL=prod` 运行 vendored OpenCode app，让稳定 Desktop chrome 在 task mode 下可见。不要默认隐藏大块 OpenCode UI；只有在明确成为 Vela 产品策略后，才移除或代理单个控件。

需要显式打开 debug chrome 时，可以用：

```bash
pnpm run dev:runtime -- --repo <target-repo> --web --opencode-shell-chrome
```

或：

```bash
VELA_OPENCODE_SHELL_CHROME=1 pnpm run dev:runtime -- --repo <target-repo> --web
```

启用后，Vela shell 链接会包含 `vela_debug_chrome=1`，vendored OpenCode app 会收到 `VITE_VELA_SHOW_OPENCODE_CHROME=true`。

## 不要做什么

- 不要把个人机器的 OpenCode 配置路径写进公开仓库。
- 不要把 provider key、token、cookie、认证 header 或带密钥的 remote URL 写进文档。
- 不要在云端 wrapper 里手写第二份 `opencode.json` 模板。
- 不要新增 Vela 自定义 provider credential 格式。
- 不要让 `.env` 中的过期模型值静默覆盖用户以为正在使用的 OpenCode profile model。

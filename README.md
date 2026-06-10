# Vela

Vela 是一个 **OpenCode-native 的 PM-to-PR 交付层**。

它不是第二套 Agent 框架，也不是只包一层 Chat UI。当前基线的产品边界是：

```txt
OpenCode 负责：Agent 会话、工具调用、提问、权限、Shell、代码执行。
Vela 负责：任务状态、worktree 绑定、OpenCode Profile 生成、产物同步、验证投影、PR 创建入口。
```

一句话理解：**一个 Vela Task 绑定一个 OpenCode primary session，由同一个 Pilot Agent 完成澄清、计划、执行、验证、提交与 PR 草稿；Vela 只做产品控制面和可信状态投影。**

## 当前主线

比赛要求的最小闭环是：

```txt
PM 自然语言需求
  -> 澄清
  -> 方案
  -> 模块定位
  -> 代码生成
  -> 写入 Conduit 实仓
  -> Lint / 单测 / 验证
  -> 提交 PR
```

Vela 当前采用更贴近“超级个体”的路线：

```txt
PM 需求
  -> 创建 Vela Task 和隔离 worktree
  -> 启动 / 绑定一个 OpenCode primary session
  -> Pilot 在同一会话内澄清、规划并写入 .vela/plan.md
  -> 用户通过 OpenCode 原生 question 批准计划
  -> Pilot 继续执行、验证、git commit，并写入 .vela/pr.md
  -> Vela 同步产物和验证状态
  -> 前端在 pr_ready 后展示 Create PR
  -> Vela API 创建 GitHub PR
```

当前事实以 `docs/current/` 为准：

- [`docs/current/baseline.md`](docs/current/baseline.md)：当前产品和架构基线。
- [`docs/current/delivery-loop.md`](docs/current/delivery-loop.md)：PM-to-PR 运行闭环与状态门槛。
- [`docs/current/documentation-system.md`](docs/current/documentation-system.md)：仓内文档分层、旧文档处理规则。

## 仓内文档入口

从这里开始读：[`docs/README.md`](docs/README.md)。

文档目录按信息寿命分层：

```txt
docs/
  README.md                 仓内文档入口
  current/                  当前事实：产品边界、运行闭环、文档规则
  architecture/             架构决策记录：稳定设计判断和边界说明
  operations/               操作手册 / live trace / 验收记录
```

根目录只保留项目入口、Agent 协作规则和必要参考资料。旧计划、私人交接、AI 生成执行草稿和过时 live trace 不在仓内长期保留；仍有效的结论必须先被消化进 `docs/current/` 或 `docs/architecture/`。

## 工作区

```txt
apps/api                Vela API、任务状态、产物同步、PR 创建入口
apps/opencode-shell     OpenCode shell 子应用和 Vela runtime surface
packages/core           共享 schema / 领域类型
packages/storage        任务状态与事件存储
packages/opencode-runner OpenCode server/profile/session 适配
packages/repo-runner    worktree / git 运行能力
packages/verifier       独立验证能力
packages/pr             PR provider 抽象
```

## 本地启动

```bash
pnpm install
pnpm run build
pnpm run test
```

首次克隆后，先从模板创建本地配置：

```bash
cp .env.example .env
```

`.env` 至少需要指向一个已经存在的目标仓库，并显式提供 OpenCode provider / model / key 配置：

```txt
VELA_SANDBOX_REPO_PATH=../conduit-realworld-example-app
VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096
VELA_OPENCODE_PROFILE_ROOT=.opencode/vela
VELA_OPENCODE_PROVIDER=your-provider-id
VELA_LITELLM_BASE_URL=http://127.0.0.1:4000/v1
VELA_LITELLM_API_KEY=
VELA_OPENCODE_MODEL=your-provider-id/your-model-id
VELA_OPENCODE_MODELS=your-model-id
VELA_GITHUB_PR_PROVIDER=gh
```

生成 Vela 隔离 OpenCode Profile，并检查当前生效配置：

```bash
pnpm run opencode:sync-env
pnpm run opencode:doctor
```

启动运行态：

```bash
pnpm dev
```

检查生成的 OpenCode Profile：

```bash
pnpm run opencode:doctor
```

只构建 OpenCode shell：

```bash
pnpm run build:opencode-shell
```

## 关键产物约定

Pilot 在任务 worktree 内只使用两个稳定产物文件：

```txt
.vela/plan.md   计划产物；包含 <!-- vela:plan-ready --> 后进入可批准状态
.vela/pr.md     PR handoff；提交后由 Vela API 读取并创建 PR
```

Vela 不再维护旧路线里的独立 DSL、静态 skill matcher、PlanAttempt/GateResult 主流程，也不再把 `context.md` / `questions.md` / `notepad.md` / `evidence.md` 当作 P0 当前产物协议。

## 设计原则

- **OpenCode 原生优先**：优先使用 OpenCode profile、agent、permission、question、plugin、session 能力。
- **一个主会话到底**：计划和执行不拆成两个 Vela runtime，不靠后端伪造第二次执行提示。
- **产物胜过口头声明**：状态推进依赖 `.vela/plan.md`、`.vela/pr.md`、git commit、验证记录和 plugin evidence，不信最终回答里的自述。
- **前端保持产品控制面**：前端展示任务状态、问题、权限、计划、验证、PR 控制，不重新实现 IDE 或 Agent runtime。
- **旧文档吸收后删除**：历史计划和 handoff 不能继续作为仓内事实入口；仍有效结论进入 `docs/current/` 或 `docs/architecture/`，原文删除。

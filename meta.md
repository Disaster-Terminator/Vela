下面只审查 **`Vela-main (1).zip` 主线**，没有把 `Vela-refactor-opencode-enhancement-layer.zip` 纳入判断。

我先给结论：**Vela 主线不是套壳 ChatGPT demo，主体架构已经达到“可冲优秀”的真实工程形态；但按比赛口径还不建议直接裸交。** 当前最大风险不在“有没有前后端/Agent”，而在 **可验证证据、Conduit 真实性约束、PR gate 最后一跳可信度、提交材料空缺、可观测/记忆加分项过度声明** 这几块。

比赛 MVP 要求是：PM 自然语言输入 → 澄清 Agent → 方案 → 模块定位 → 代码生成 → 写入 Conduit 实仓 → Lint/单测 → 提交 PR，并且必须真实接入 Conduit、三端齐备、可现场演示 L1。 扣分项里还明确点名：不能无自动化测试、不能关键能力 mock、不能只做对话 UI 不接仓库和测试链路。 这个口径下，Vela 的架构方向是对的，但有几个点会被评委追问到很疼。

## 1. 审查范围与运行验证状态

审查范围是 `/mnt/data/audit/Vela-main`，主线结构为：

```txt
apps/
  api              Fastify / Node 后端
  web              React 前端控制台
  opencode-shell   定制 OpenCode shell
packages/
  core
  opencode-runner
  repo-runner
  storage
  verifier
  pr
docs/
scripts/
.github/workflows/
```

我尝试做本地质量门禁，但这个环境没有 `pnpm`，`corepack pnpm -v` 下载 `pnpm@10.11.0` 时因 DNS `EAI_AGAIN registry.npmjs.org` 失败，所以 **没有完成真实 `pnpm install / build / test` 运行验证**。下面结论是 **静态代码审查 + 文件证据审查**，不是“我已在本环境跑绿”的结论。

本仓库自身配置了 CI：`.github/workflows/quality-gates.yml` 会跑 install、typecheck、tests、build；根 `package.json` 也有 `build / typecheck / test / live` 等脚本。主线测试文件数量不少，排除 vendored OpenCode 后约 100+ 个测试文件，这点是加分的。

## 2. 总体评分判断

静态审查下，我给 Vela main 的当前分档是：

| 维度           |  静态判断 | 说明                                                                               |
| ------------ | ----: | -------------------------------------------------------------------------------- |
| 技术深度与创新性 30% | 24–26 | OpenCode-native 交付层、profile/plugin、PR gate、worktree/artifact 设计比较扎实              |
| 工程完整度 25%    | 17–20 | 三端齐备、repo/worktree/PR 都有；但 verifier 未真正接入主流程、Conduit 真实性未强校验、PR 最后一跳 gate 需收紧    |
| 业务价值 20%     | 15–17 | PM 控制台、问题/权限/计划/PR 状态都有；但 diff/verify 面板与实际数据源有断层                                |
| 代码质量与文档 10%  |   7–8 | 包边界清晰、测试多、文档多；但文档有几处“已覆盖”说得比代码更满                                                 |
| 数据与合规 5%     |     4 | `.env.example` 没有真实 key，方向正确；但最终 README 要声明模型/密钥配置方式                             |
| 材料完整度 10%    |   4–6 | `docs/submission-materials/README.md` 仍有团队、视频、源码、Conduit fork、commit 等待填写项，提交风险大 |

**当前大约是 75±4 分的静态状态。** 如果补齐 P0 风险、给出一条真实 Conduit L1 运行证据和 PR 链接，能冲到 **85+**；如果答辩现场 PR 或验证链路卡住，会从“优秀架构”被打回“工程证据不足”。

## 3. MVP 逐项审查

| MVP 项         | 结论        | 证据与问题                                                                                                                                                    |
| ------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PM 自然语言输入     | 通过        | `apps/web/src/apiClient.ts` 调 `POST /api/tasks`；`apps/api/src/index.ts:251-280` 创建 task、记录 requirement、绑定 runtime、启动 planning                            |
| 澄清 Agent      | 强通过       | OpenCode profile 内置 `vela-pilot`，使用 OpenCode question 做澄清、计划批准、权限确认；`packages/opencode-runner/src/profile-files.ts` 有清晰的 planning/execution/TDD skill 约束 |
| 方案与模块定位       | 通过        | `.vela/plan.md` + `<!-- vela:plan-ready -->` 作为 plan artifact；`apps/api/src/index.ts:972-1007` 同步 plan 并推进 `plan_ready`                                  |
| 代码生成          | 架构通过      | 代码修改交给同一个 OpenCode primary session，Vela 管 task、worktree、artifact、gate；不是简单 prompt 输出                                                                     |
| 写入 Conduit 实仓 | 部分通过，需补强  | `packages/repo-runner` 基于 `VELA_SANDBOX_REPO_PATH` 创建 git worktree；但 API preflight 只检查目录存在/可写，不验证它真的是 Conduit                                            |
| Lint / 单测通过   | 部分通过，高风险  | OpenCode workflow plugin 会追踪 verification；但 `packages/verifier.runVerifier()` 基本只在测试里用，主 API 流程没有真正调用 verifier                                           |
| 提交 PR         | 通过但需加锁    | `POST /api/tasks/:id/pr` 有 GitHub token/gh provider；但创建 PR 前没有重新 `syncArtifacts` + 重新计算完整 gate                                                           |
| 三端齐备          | 通过        | React Web + Fastify API + OpenCode runner/profile/plugin 三层完整                                                                                            |
| 可现场演示         | 具备基础，但需证据 | `scripts/live-pr.mjs` 和 Playwright live acceptance 存在；但默认 live 用 L2 草稿需求，现场 L1 快速链路证据还需补                                                                 |

## 4. 最大亮点

第一，**Vela 的定位是对的**。`README.md` 明确说 Vela 是 OpenCode-native 的 PM-to-PR 交付层，OpenCode 负责 coding-agent session、模型循环、工具、shell、question、permission 和代码执行，Vela 负责 task、Conduit worktree、状态投影、artifact、验证门槛和 PR 创建入口。这比“自己写一个聊天框 + 调模型”高级很多，也更符合赛题强调的 Skill/Agent/Orchestrator 分层。

第二，**人工介入链路比较自然**。API 里有 runtime events、question respond、permission respond、abort、repair 等路径；profile 里规划阶段不允许改代码，执行阶段要求同 session、测试优先、验证、commit、`.vela/pr.md`，整体流程控制感强。

第三，**PR gate 的意识很强**。`apps/api/src/index.ts` 里 gate 会检查 runtime binding、handoff、commit、verification、test evidence、pending question/permission、plugin verification 等；测试里也覆盖了 verification 失败后拒绝 PR、PR body 去内部上下文、缺少测试证据进入 repair 等场景。

第四，**OpenCode plugin 是核心壁垒**。`packages/opencode-runner/src/profile-files.ts` 里对 Pilot、Explorer、Reviewer、TDD、writing-plans、executing-plans、writing-skills 有比较细的协议，甚至禁止 agent 自己 push/PR。这是可以在答辩里重点讲的创新点：Vela 不是重新造 coding agent，而是把 OpenCode runtime 包成可审计交付协议。

## 5. 主要硬伤与风险

### P0-1：PR 创建接口最后一跳不够可信

`apps/api/src/index.ts:701-745` 的 `POST /api/tasks/:id/pr` 当前逻辑大致是：

1. 取 task；
2. 判断 `task.stage` 是 `pr_ready` 或 `pr_created`；
3. 查 failed plugin verification；
4. 查 handoff verification；
5. 调 `options.createPr()`。

问题是：**它没有在创建 PR 前重新 `syncArtifacts()`，也没有重新跑完整 `prReadyGateForTask()`。**

这意味着如果 task 曾经进入过 `pr_ready`，之后 worktree、handoff、pending question、permission、diff/test evidence 出现变化，PR route 不一定用最新状态拦截。虽然 snapshot 里会算 gate，但“按钮显示”和“接口创建 PR”不是同一个强校验点。比赛里“提交 PR”是硬闭环，这个口子必须收紧。

建议改法：

```ts
// POST /api/tasks/:id/pr 内部开头
const synced = syncArtifacts(storage, task, options);
const latestTask = storage.getTask(task.id) ?? synced.task;

const gate = prReadyGateForTask(storage, latestTask, options, {
  binding,
  prHandoff,
  verify,
  change,
  failedPluginVerification,
  failedPrHandoffVerification,
  hasVerificationEvidence
});

if (!gate.ready) {
  return reply.code(409).send({
    error: "task is not ready for PR",
    code: "PR_GATE_NOT_READY",
    gate
  });
}
```

同时，`prReadyGateForTask()` 里现在对 `pr_ready/pr_created` 阶段会忽略 pending question/permission：`deliveryAlreadyReady` 后 pending 检查直接跳过。这个设计可能是为了忽略交付后的 skill 反哺问题，但应该只豁免“post-delivery skill memory question”，不能泛化忽略所有新 pending interaction。

### P0-2：Conduit 真实性没有强校验

比赛明确要求 sandbox repo 必须基于 Conduit，不能用无关 mock 仓库。 但 `apps/api/src/server.ts:307-364` 的 preflight 只做了：

```ts
sandboxRepo: checkExistingDirectory(input.sandboxRepoPath)
```

`checkExistingDirectory()` 只检查存在、可读写。它不检查：

* 是否 git repo；
* 是否 Conduit fork；
* 是否包含 `frontend` / `backend`；
* 是否有 RealWorld/Conduit 标识；
* remote 是否指向 `conduit-realworld-example-app` 或团队 fork；
* package/scripts 是否满足演示验证。

这会被评委追问：“我把一个空 git repo 放进去，也能 ready 吗？” 目前答案接近“能过 preflight”。

建议加一个 `assertConduitRepo()`：

```ts
function checkConduitRepo(path?: string): RuntimeStatusCheck {
  // 1. path exists + writable
  // 2. .git exists or git rev-parse --is-inside-work-tree
  // 3. frontend/package.json + backend/package.json exists
  // 4. grep README/package for conduit/realworld
  // 5. optional: git remote -v contains conduit-realworld-example-app or allow explicit override
}
```

并在 runtime status 页面展示 `sandboxRepo.kind = "conduit"`，答辩时非常加分。

### P0-3：`packages/verifier` 存在，但没有真正接入主流程

`packages/verifier/src/index.ts:46-101` 已经实现了 `runVerifier()`，能运行计划命令并生成 `VerifyReport`。但全仓搜索看，`runVerifier` 主要只在 verifier 自身测试里出现；`apps/api/src/index.ts` 有 `verifyRun?: CommandRunner` 类型，却没有真正的 `/api/tasks/:id/verify` 路由或执行调用。

同时前端 endpoint 模型里有 `verify: /api/tasks/:id/verify`，但 API 侧没看到对应路由。这会造成两个问题：

1. 文档说“`packages/verifier` 运行计划里的验证命令”，但实际主链路主要依赖 OpenCode plugin 的 `.vela/verification-status.json`。
2. 评委要看 “Lint / 单测通过率” 时，Vela 不能清晰证明是后端 Orchestrator 统一跑了验证，而像是 agent 自己说验证过。

建议二选一：

* **方案 A：真正接入 verifier。** 计划批准后从 `.vela/plan.md` 提取命令，API 调 `runVerifier()`，存 `verify_report` artifact，PR gate 必须读取它。
* **方案 B：文档降级。** 明确说 P0 验证由 OpenCode workflow plugin 捕获命令和状态，`packages/verifier` 是备用 executor，避免“过度声明”。

我建议选 A，因为比赛强调可验证性，而且你们已经写了 verifier 包。

### P0-4：diff 面板与真实 diff 数据源断层

API 的 `/api/tasks/:id/diff` 只返回 `change_summary` artifact：

```ts
return { files: change?.filesChanged.map(...) ?? [], unifiedDiff: change?.patch ?? "" };
```

但主流程里没有看到稳定的 `change_summary` 生产者；真正的 live shell 改动更可能只存在 git worktree 里。结果是：PM UI 可能显示空 diff，或者 diff 不等于真实 git diff。

此外 `taskSnapshot()` 没有返回 `diff` 字段，而前端 `TaskSnapshotDto` 和 diff side panel 期望 `snapshot.diff`。这会影响“PM 看见代码差异、人工确认”的产品可信度。

建议：

* `/diff` fallback 到 `git diff baseSha...HEAD`；
* snapshot 可带轻量 diff summary；
* 如果 `change_summary` 与 git diff 不一致，PR gate 给出 `diff_artifact_mismatch`；
* L1 演示时必须让 UI 能看到真实 changed files。

### P0-5：测试豁免现在太容易被 handoff 文本伪造

`hasExplicitNoTestWaiver()` 当前是对 `.vela/pr.md` 文本做正则匹配，只要 handoff 里出现“测试豁免 / 用户 / question / 同意”等字样，就可能认为 no-test waiver 成立。虽然 profile 要求通过 question，但 API gate 本身没有绑定真实 question record。

这在安全性上不够硬：agent 可以在 `.vela/pr.md` 里写“用户已同意测试豁免”。

建议：

* no-test waiver 必须绑定一条 `question_requests` resolved 记录；
* handoff 里写 question id；
* API 校验该 question id 的 answer 确实是用户确认；
* 或新增 `test_waiver` artifact，由 API 在用户点击时创建，agent 不能自己伪造。

### P0-6：提交材料仍有空项

`docs/submission-materials/README.md:11-18` 里团队名称、成员名单、分工、在线 Demo、演示视频、Vela 源码仓库、Conduit fork、最终 commit 都是“待填写”。而比赛提交材料明确要求 Demo、3–8 分钟视频、源码仓库、README、架构图、AI 使用说明、工程难点、部署说明等。

这不是小问题：材料完整度占 10%，而且材料空项会让评委天然怀疑“现场是不是跑不通”。

## 6. 加分项逐项判断

| 加分项                  | 当前状态 | 审查判断                                                                                                                        |
| -------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------- |
| 新需求模式新增 1 个 Skill 文件 | 部分成立 | 有 `delivery-skills/` + profile projection + writing-skills 机制；但“新增一个 Skill 不改主干即可支持”的现场证明还缺少样例和测试                           |
| 断点重放                 | 部分成立 | 有 task events、stage、question、permission、abort、repair、artifact sync；但还不是完整事件溯源式 replay UI                                    |
| 跨栈一致性                | 弱部分  | Agent 可同时改前后端，gate 要验证；但没有后端 schema 自动驱动前端类型/mock/call sites 的机制                                                            |
| 可观测性                 | 弱部分  | SQLite schema 有 `model_calls`，live E2E 能读 OpenCode session token/cost；但主流程没有看到实际写 `createModelCall/updateModelCall`，也没有监控面板 |
| 业务上下文反哺              | 弱部分  | storage 有 `delivery_memories`，profile 有 skill proposal；但没有看到 planning 前相似需求自动召回的接入                                          |
| 澄清深度                 | 强    | OpenCode question、planning gate、owner check、计划批准都比较完整                                                                       |

这里要特别注意：文档 `docs/README.md` 里把可观测、业务记忆写成“部分落地”是可以的，但提交/答辩时不要讲成“已完整实现”。评委如果看代码，`model_calls` 和 `delivery_memories` 目前更像 **schema-ready**，不是 **production-integrated**。

## 7. 文档和实现不一致的地方

这几处建议立刻改，否则容易被认为“文档包装过度”。

| 文档说法                           | 实际代码状态                                                                  | 建议                             |
| ------------------------------ | ----------------------------------------------------------------------- | ------------------------------ |
| `packages/verifier` 运行计划里的验证命令 | `runVerifier` 没接入 API 主流程                                               | 接入或改成“备用验证执行器”                 |
| diff / verify 面板完整             | diff 依赖 `change_summary`，snapshot 不带 diff；verify endpoint 前端声明但 API 缺路由 | 补 API 或改前端模型                   |
| `model_calls` token/延迟/成本      | schema 和 storage 方法存在，但主流程没写入                                           | 接 OpenCode session stats 或文档降级 |
| `delivery_memories` 相似召回       | storage 方法存在，但 planning 未使用                                             | 接入 prompt packet 或文档降级         |
| 提交材料“已补齐”                      | 实际还有多个“待填写”                                                             | 填真实链接/commit/视频                |

## 8. 建议立即修的 P0 清单

按优先级排：

1. **PR route 强制重算 gate。** 在 `POST /api/tasks/:id/pr` 内先 `syncArtifacts()`，reload task/artifacts，重算 `prReadyGateForTask()`，不 ready 直接 409。
2. **Conduit repo preflight。** 不只检查目录存在，必须证明是 Conduit fork/clone。
3. **接入 verifier 或降低声明。** 最好接入 `runVerifier()`，生成真实 `verify_report`，PR gate 读取它。
4. **diff fallback 到真实 git diff。** `/api/tasks/:id/diff` 不应只依赖 `change_summary`。
5. **测试豁免绑定真实用户 question。** 不要只靠 `.vela/pr.md` 正则。
6. **补一条 L1 快速验收脚本。** 当前 live acceptance 默认是 L2 草稿功能，适合展示强能力，但现场可能太慢；建议新增 `acceptance:l1-reading-time` 或 `acceptance:l1-about-tab`。
7. **填完提交材料。** 视频、源码、Conduit fork、最终 commit、团队信息、分工全部补齐。
8. **移除或解释 `.env.example` 里的 `VELA_ACCEPTANCE_FAKE_EXECUTION` / `VELA_ACCEPTANCE_FAKE_PR`。** 即使代码里没用，比赛扣分项明确怕 fake/mock，环境变量名字会造成负面联想。

## 9. P1 冲高分清单

这些不是保命项，但会明显提升档位：

* **可观测面板最小闭环**：从 OpenCode session 读 provider/model/tokens/cost/latency，写 `model_calls`，前端加一个“本次运行成本”卡片。
* **业务记忆最小闭环**：`pr_ready` 后生成 delivery memory；新 task planning 前按 requirement 做相似召回，注入 prompt packet。
* **Skill 现场演示样例**：准备一个“新增 1 个 Skill 文件后支持某 L1 模式”的 commit 或录屏，证明不改主干。
* **跨栈一致性 gate**：对于 L2 Article 字段变更，检查 Sequelize model/controller/frontend form/article preview/detail/test 是否成套变更。
* **PR provider preflight**：本地演示前验证 `gh auth status` 或 GitHub token push 权限，避免最后一步才失败。
* **证据目录标准化**：每次 live run 产出 `summary.json`，包含 requirement、taskId、baseSha、headSha、changedFiles、commands、test results、PR URL、video timestamp 对应点。

## 10. 答辩时推荐讲法

不要把 Vela 讲成“我们做了一个自动写代码工具”。更好的说法是：

> Vela 不是 coding agent 本身，而是把 OpenCode runtime 封装成一个可审计、可暂停、可修复、可验证的 PM-to-PR 交付协议。OpenCode 负责模型循环和工具执行；Vela 负责需求状态、Conduit worktree、artifact、question/permission、verification gate 和 PR 出口。

然后用三张图讲：

1. **Runtime 分层图**：Web → API → OpenCode session → Conduit worktree → GitHub PR。
2. **Artifact gate 图**：plan → code/test → verification → commit → pr.md → pr_ready → PR。
3. **Human-in-loop 图**：澄清 question、计划批准、permission、repair、测试豁免。

最后现场演示只选 L1，不要一上来跑 L2 草稿功能。L2 可以作为“我们已经能覆盖跨栈”的备用视频或第二段演示。

## 11. 最终判断

**主线 Vela 值得继续打磨，不需要推倒。** 它已经具备比赛最核心的工程形态：前端对话页、Node 后端、OpenCode Agent 编排、真实 worktree、artifact gate、PR 创建、测试体系和 live runner。它不是“只会聊天”的项目。

但如果现在提交，评委最可能扣分的点是：

* “你怎么证明 sandbox repo 一定是 Conduit？”
* “Lint/单测到底是谁跑的？API verifier 为什么没接进主链路？”
* “Create PR 前是不是重新校验了最新 diff/test/handoff？”
* “可观测和业务记忆是不是只建了表？”
* “提交材料为什么还有待填写？”

把上面 P0 修完，再补一条真实 L1 Conduit run 的证据和 PR 链接，这个项目就从“架构不错但证据不足”变成“能现场交付、能解释抽象、能冲优秀”的状态。

## 结论

Vela 现在**不是套壳 ChatGPT**，仓库里已经有真实的三层结构：`apps/web` 前端、`apps/api` Node 后端、`packages/*` 编排/Skill/Artifact/Verifier/PR/OpenCode runner。按比赛要求看，它已经接近 MVP 闭环：PM 输入 → 澄清/计划 → Skill/上下文 → OpenCode 执行 → Conduit worktree diff → 验证 → PR。比赛明确要求这条链路必须真实跑到 Conduit 实仓、Lint/单测、PR，并且三端齐备。

但我不会把它判定为“已经稳过 MVP”。**最大缺口不是架构，而是缺少一次可复现的 live 证据**：真实 Conduit 仓库、真实 OpenCode server、真实 diff、真实 verifier、真实 PR URL。如果没有这条证据，评审仍可能按“关键能力未真实跑通 / 自动化测试不足 / UI 套壳风险”扣档。比赛扣分项也明确打在这些点上。

我的判断：**P0 可冲，演示链路代码基本齐；优秀档需要补 live 证据；卓越档还差泛化 Skill、上下文召回、断点重放、观测面板和跨栈一致性的可演示深度。**

---

## 1. 比赛要求对照

| 比赛项            | Vela 当前状态                                                                                |   判定 | 主要风险                                               |
| -------------- | ---------------------------------------------------------------------------------------- | ---: | -------------------------------------------------- |
| 前端对话页          | `apps/web` 有首页输入、任务页、Run Console、OpenCode shell 跳转、Diff/Logs/PR/权限/问题卡片                  |    ✅ | 运行态更多依赖 OpenCode shell，Vela 自己的任务页偏“汇总/控制台”        |
| Node 后端        | `apps/api` Fastify API 完整，含 task、snapshot、stream、artifact、verify、pr、runtime status       |    ✅ | live 环境配置不全会直接退化/失败                                |
| AI 编排          | `orchestrator`、`skills`、`artifacts`、`model-adapter`、`opencode-runner` 都存在                | ✅/⚠️ | DSL fallback 和 context map 仍有硬编码味道                 |
| Conduit 实仓写入   | `repo-runner` 创建 git worktree；OpenCode 执行限定在 worktree；diff 进入 change artifact            |   ⚠️ | 静态代码具备，但我没有看到真实 smoke 输出/PR 证据                     |
| 澄清 → 方案 → 模块定位 | Skill slots、OpenCode questions、`.vela/tasks/<id>/plan.md`、context manifest、delivery plan | ✅/⚠️ | full runtime 路径依赖 OpenCode 按约定写 plan-ready 文件      |
| Lint / 单测      | `verifier` 能跑 `npm run test`、`npm run build -w frontend`，记录报告                            |   ⚠️ | `npm run test` 多数 Skill 配成 optional；没有真实 lint gate |
| 提交 PR          | `packages/pr` 支持 GitHub API / `gh` 创建 PR，API 里有 PR artifact                              |   ⚠️ | 必须配置 token/gh 并跑出真实 PR URL                         |
| 人工介入           | 权限、问题、澄清、steer、abort、retry、accept plan 都有接口/UI                                           |    ✅ | 断点“修改 artifact 后重放下游”还不完整                          |
| 过程留痕           | storage 有 events/artifacts/model_calls/delivery_memories/verify/pr 表                     | ✅/⚠️ | OpenCode 主执行的 token/cost 观测不完整                     |

---

## 2. Vela 已经做对的地方

### 2.1 产品边界是对的

README 和代码都体现了一个正确方向：**Vela 不自研 IDE/TUI，不把 OpenCode 当黑盒启动器，而是把 OpenCode 作为 runtime/coding engine；Vela 自己掌握任务协议、Artifact、Skill、Gate、PR 和可观测闭环。**

仓库证据：

* `README.md:3-16`：Vela 定位为 Codex Web-like PM-to-PR delivery console。
* `README.md:35-59`：定义 `requirement → dsl → skill_match → context_manifest → delivery_plan → opencode_execution → change_artifact → verify_report → pr_artifact`。
* `docs/spikes/design-freeze.md:24-45`：明确 Vela owns protocol，OpenCode owns primary session。

这个方向符合比赛“不是 AI 写多少行，而是上下文工程、流程编排、Skill 抽象”的考察重点。

### 2.2 后端闭环代码基本齐

`apps/api` 不是假的 CRUD。它已经在做真实运行时编排：

* `apps/api/src/server.ts:73-97`：`/api/runtime/status` 区分 `full_runtime` / `misconfigured`。
* `apps/api/src/server.ts:126-170`：创建真实 Conduit worktree，绑定 OpenCode runtime。
* `apps/api/src/index.ts:473-510`：创建任务，写事件，返回相似历史记忆。
* `apps/api/src/index.ts:814-876`：从 OpenCode 写入的 plan 文件同步 DSL、Skill、Context、Plan artifact。
* `apps/api/src/index.ts:878-934`：接受计划后校验计划质量，启动执行。
* `apps/api/src/index.ts:3727-3840`：执行完成后保存 change artifact、verify report，推进到 `pr_ready`。
* `apps/api/src/index.ts:1417-1492`：从 verified/pr_ready 创建 PR artifact。

这套不是“页面展示模型输出”，而是有后端状态机和 artifact 链。

### 2.3 Skill 体系已经有比赛题型覆盖

`packages/skills/src/index.ts` 有注册表和 schema，Skill 包通过 `contract.json + SKILL.md` 加载。内置 Skill 覆盖面不错：

* `frontend-display-derived-field`：文章字数统计、预计阅读时间。
* `frontend-highlight-list-items`：Popular Tags 前 N 个打标。
* `frontend-add-tab`：Profile About Me Tab。
* `frontend-display-existing-api-field`：updatedAt 展示。
* `article-persisted-field`：Article 加 coverImage/status 类字段。
* `backend-comment-reactions`：评论点赞/反应。

这基本对齐公开 L1/L2 题型。比赛提交材料里也要求展示端到端流程、架构图、难点、README、视频和 PR 结果，Vela 的仓库结构已经能支撑这些材料。

### 2.4 Artifact / audit / verifier 有实际工程价值

`packages/artifacts` 和 `packages/verifier` 不是装饰：

* `buildSkillContextManifestFromWorktree` 会检查候选文件是否真实存在。
* `buildChangeArtifactFromDiff` 会从 git diff 生成 change artifact，并检查 forbidden files、outside allowed globs、测试缺失等风险。
* `runVerifier` 会执行 Skill 声明的验证命令，记录 exitCode、stdout/stderr 摘要和 overall status。
* `packages/storage` 有 artifacts versioning，保存 stale 状态；有 model call、verify run、PR artifact、delivery memory 表。

这部分是 Vela 最像“工程系统”而不是“提示词 demo”的地方。

---

## 3. 最大问题

### 问题 1：缺少真实 live 证据，这是最高风险

我看到仓库里有：

* `pnpm run smoke:p0-live`
* `pnpm run accept:p0`
* `apps/api/scripts/live-p0-smoke.mjs`
* `apps/web/e2e/live-p0.spec.ts`
* `apps/api/scripts/p0-acceptance.mjs`，并且 `disallowFakeRuntime: true`

这说明你们意识到了真实验收的重要性。但我没有看到一次真实输出：task id、diff 文件、verifier passed、PR URL、录屏证据。

比赛现场最硬的问题会是：

> 你现在能不能从一个 L1 PM 需求，真实改 Conduit 仓库，跑验证，然后生成 PR？

如果这条不能稳定跑，架构再好也危险。

### 问题 2：full runtime 路径太依赖 OpenCode 按协议写文件

当前 full runtime 的 planning 路径大概是：

```txt
POST /api/tasks
→ bind worktree + OpenCode session
→ OpenCode planning prompt
→ OpenCode 写 .vela/tasks/<taskId>/plan.md
→ 必须带 <!-- vela:plan-ready -->
→ Vela 同步 artifact
→ 等待用户 accept plan
```

这个设计对，但演示风险很高。OpenCode 只要没写对文件、没写 marker、plan quality gate 没过，任务就会卡在 clarifying / waiting_user / failed。

建议至少补一个“计划同步失败时的可见错误 + 一键重试 + fallback plan draft”，不然现场很难解释。

### 问题 3：DSL fallback 仍然硬编码，削弱 Skill 抽象说服力

`apps/api/src/index.ts:3418-3547` 的 `buildRequirementDsl` 通过关键字识别 updatedAt、word count、comment likes、coverImage、Popular Tags、About Me 等模式，最后未知需求还会 fallback 到文章字数统计。

这对 P0 演示有用，但对答辩不利。因为比赛很看重“新增需求模式只新增一个 Skill，不改主干”，也把 prompt/硬编码主干列为扣分点。

现在的问题是：**新增 Skill 虽然可以注册，但主干 DSL 路由和上下文候选仍然可能需要改代码。**

### 问题 4：上下文定位还偏静态表

`packages/artifacts/src/index.ts` 有 `conduitContextCandidatesFor`，里面维护了 Conduit 的静态候选文件映射。这个比没有强，但还不是“真正的上下文工程”。

风险是：

```txt
新增 Skill 文件
→ changePolicy / contextStrategy 写了 glob
→ 但主干没有对应静态 candidate
→ context manifest 质量下降
→ 仍要改 packages/artifacts
```

这会削弱“新增模式只加 Skill 文件”的主张。

### 问题 5：Lint/单测口径不够硬

`verifier` 是好的，但当前 Skill 常见配置是：

```txt
npm run test: required false
npm run build -w frontend: required true
```

比赛 MVP 明确写了 Lint / 单测通过率。Conduit 原仓可能没有 lint script，这可以解释，但你们需要在 README 和 evidence 里说清楚：

* Conduit 原仓无 lint script；
* Vela P0 verifier 不伪造 lint；
* P0 实际执行 `npm run test` + `npm run build -w frontend`；
* 如果补了 ESLint，就跑 `npm run lint`。

现在如果只跑 build，评审可能认为自动化测试兜底不足。

### 问题 6：可观测性还没到加分项水平

`packages/storage` 有 `model_calls`，DSL model adapter 也会记录 tokens/latency。但 OpenCode planning/execution 的模型调用、token、成本大概率没有完整归档到统一监控面板。

比赛加分项是“每次 AI 调用记录 tokens / 延迟 / 成本，附简易监控面板”。现在是**部分具备数据结构，缺少完整采集和展示**。

### 问题 7：断点重放是半成品

已有：

* artifact versioning；
* stale downstream；
* retry / abort；
* stage transition；
* plan accept gate。

但还不是完整的：

```txt
暂停某阶段
→ 人改 DSL/Plan/Context
→ 标记下游 stale
→ 从某 artifact 重放下游
→ UI 展示版本差异
```

所以答辩时可以说“具备 artifact stale 和 retry 基础”，不要夸成完整事件溯源重放。

---

## 4. 我会怎么定优先级

### P0 必须马上补：真实证据包

先不要继续抽象。先跑出一份可以给评委看的证据：

```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm run test
```

然后准备真实 runtime：

```bash
unset VELA_ACCEPTANCE_FAKE_EXECUTION
unset VELA_ACCEPTANCE_FAKE_PR

# .env 里至少配：
# VELA_SANDBOX_REPO_PATH=/absolute/path/to/conduit-realworld-example-app
# VELA_WORKTREE_ROOT=/absolute/path/to/.vela/worktrees
# VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096
# VELA_GITHUB_PR_PROVIDER=gh
```

启动后先验 runtime：

```bash
curl http://127.0.0.1:8787/api/runtime/status
```

必须看到类似：

```json
{
  "mode": "full_runtime"
}
```

然后跑：

```bash
pnpm run smoke:p0-live -- --api http://127.0.0.1:8787 --create-pr --permission-reply once --auto-runtime-questions
```

把输出沉淀成：

```txt
docs/evidence/live-p0-run.md
```

里面必须有：

* task id；
* 原始 PM 需求；
* 生成的 DSL / Skill / context / plan；
* 改了哪些 Conduit 文件；
* git diff 摘要；
* verifier 命令和 exitCode；
* PR URL；
* 失败重试记录，如果有。

### P0 第二优先级：补 verifier 口径

把 README 和 verifier 输出写清楚：

```txt
P0 verification:
- npm run test
- npm run build -w frontend
- 如果 Conduit fork 添加 lint，则 npm run lint
```

不要说“Lint 通过”但实际没跑。可以说“Conduit 原仓无 lint script，Vela 不伪造 lint，当前以 test + frontend build 作为 P0 自动化验证；P1 补 ESLint gate”。

### P0 第三优先级：修文档里的过期表述

README 里如果还有“real OpenCode execution adapter not wired / fake runtime”这种旧说明，要删掉或改成现状。否则评委扫 README 会误判你们关键链路还是 fake。

---

## 5. P1 / 加分项整改建议

### 5.1 把 Skill 真正做成“只新增一个文件”

要改两点：

第一，把 DSL routing 从 `buildRequirementDsl` 的硬编码里迁出来。每个 Skill 提供：

```json
{
  "match": {
    "keywords": [],
    "examples": [],
    "negativeExamples": []
  },
  "dslHints": {}
}
```

主干只做统一 matcher，不认识就澄清，不要 fallback 到 word count。

第二，context 不要靠静态 map。支持 Skill 的 `contextStrategy.globs` 真正展开：

```txt
skill.contextStrategy.globs
→ git ls-files / fast-glob
→ rg 关键词
→ 文件存在性检查
→ hash
→ context manifest
```

这样答辩现场才敢说“新增模式只新增 Skill 包”。

### 5.2 做一个极简观测面板

不用复杂，任务页加一个 `Model Calls` 面板即可：

| phase | provider | model | latency | inputTokens | outputTokens | cost | status |
| ----- | -------- | ----- | ------: | ----------: | -----------: | ---: | ------ |

数据从 `model_calls` 读。OpenCode 拿不到 token 时也要记录：

```txt
provider=opencode
model=unknown/runtime-reported
latency=xxx
tokens=null
cost=null
status=completed
```

不要空着。

### 5.3 做“可解释的重放”，不是全量重放

P1 不必做复杂 DAG。先做一个端点：

```txt
POST /api/tasks/:id/replay
{
  "from": "delivery_plan"
}
```

行为：

```txt
标记 change_artifact / verify_report / pr_artifact stale
重置 stage 到 plan_ready 或 executing
重新生成 execution contract
重新跑 OpenCode execution
```

UI 上显示：

```txt
v1 plan accepted
v2 plan replayed from delivery_plan
downstream artifacts stale
```

这就足够解释“断点重放”。

### 5.4 跨栈一致性不要硬吹

现在 `article-persisted-field` 能覆盖 coverImage 类 L2，但还不是自动跨栈类型传播。建议答辩说：

> 当前 P0/P1 通过 fullstack Skill 的 context、changePolicy、verify contract 约束跨栈一致性；自动从后端 schema 生成前端类型/Mock 是下一步。

如果硬说“已经自动驱动前端类型 / Mock / 调用点更新”，容易被追问打穿。

---

## 6. 最终交付材料建议

比赛要求提交 Demo、视频、仓库、README、架构图、AI 使用说明、工程难点等。 Vela 最适合这样组织：

```txt
README.md
docs/
  architecture.md
  ai-usage.md
  demo-script.md
  evidence/
    live-p0-run.md
    live-p0-artifacts.json
    live-p0-diff.patch
    live-p0-verify-report.json
    live-p0-pr.md
  decisions/
    opencode-runtime-boundary.md
    skill-artifact-orchestrator-boundary.md
```

演示视频只讲一条稳链路：

```txt
文章详情页新增字数统计，并展示预计阅读时间
```

不要现场挑战 L2。L2 可以作为“已有 Skill 与架构支持”的材料展示，不要作为主演示链路。

---

## 7. 最后判断

Vela 当前最强的地方是：**边界感对，工程层次完整，已经从 demo-runner 进化到 API/Web/runtime/artifact/PR 的产品化链路。**

最危险的地方是：**现场不看你有多少抽象，只看你能不能真实跑完一次 Conduit PM-to-PR。**

所以我的拍板建议是：

1. **立刻冻结功能开发。**
2. **优先跑通并保存 live P0 证据。**
3. **补 README 中 verification / runtime / PR 的真实口径。**
4. **只修两个抽象硬伤：DSL fallback 默认 word-count、context 静态 map。**
5. **答辩不要吹满“卓越项全实现”，要讲清楚：MVP 闭环已落地，加分项中 Skill/Artifact/Memory/Observability 已有基础，Replay/跨栈自动传播是下一阶段。**

这样最稳。

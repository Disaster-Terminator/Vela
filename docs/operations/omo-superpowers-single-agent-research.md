# OMO / Superpowers / OpenCode 工作流调研

日期：2026-05-30

## 结论摘要

Vela 当前最需要学习的不是 OMO 的多 agent 编排，而是 OMO 单 agent 模式背后的工作协议，以及 Superpowers 对设计、计划、TDD、验收证据的纪律约束。OMO 的具体触发词和内部目录名只是源码证据，不应进入 Vela 的产品命名或代码常量。

正确方向是把 Vela 建成 OpenCode 的增强层：

```txt
Vela 任务入口
  -> 一个隔离 worktree
  -> 一个 OpenCode primary session
  -> 注入 Vela 单 agent 任务工作协议
  -> 同一个 agent 完成理解、探索、澄清、计划、实现、验证
  -> Vela 索引 artifact、执行 gate、独立验证、PR handoff
```

Vela 不应先引入自研 planner/executor 多 agent 框架。当前首要目标是把单 agent 跑通，让它不退化成聊天机器人。

## 调研来源

本地 OMO 默认分支：

```txt
/home/raystorm/projects/oh-my-openagent
```

重点文件：

- `docs/guide/orchestration.md`
- OMO 单 agent 模式的 prompt 文档
- `src/hooks/keyword-detector/hook.ts`
- `src/hooks/keyword-detector/constants.ts`
- `src/hooks/keyword-detector/detector.ts`
- OMO 单 agent 模式的 keyword detector 源码
- `src/features/builtin-commands/templates/ralph-loop.ts`
- `src/hooks/prometheus-md-only/hook.ts`
- `src/hooks/prometheus-md-only/path-policy.ts`
- `src/hooks/start-work/start-work-hook.ts`

Superpowers 本地技能：

- `brainstorming/SKILL.md`
- `writing-plans/SKILL.md`
- `test-driven-development/SKILL.md`
- `verification-before-completion/SKILL.md`
- `subagent-driven-development/SKILL.md`

Context7 文档补充：

- `/anomalyco/opencode`
- `/websites/opencode_ai_plugins`
- `/obra/superpowers`

Context7 对 OpenCode 的关键补充是：OpenCode 支持 plugin hook，例如 `chat.message` 和 `tool.execute.before`；支持自定义 agent、permission、custom tools。这说明 Vela 可以在 OpenCode 原生扩展点上做增强，而不是在 Vela API 外层重写一个 agent runtime。

Context7 对 Superpowers 的关键补充是：Superpowers 的核心是 design before code、tests before implementation、verification before completion。它不是 UI，也不是多 agent 本身，而是一组强制执行的工程工作流。

## OMO 单 Agent 模式

OMO 文档把使用方式分成三类：

```txt
简单任务：直接 prompt
复杂但懒得解释：输入 OMO 单 agent 模式触发词
复杂且需要精确编排：@plan -> /start-work
```

Vela 当前应优先学习第二类：把当前主 agent 变成一个有纪律的持续工作者，而不是先让“所有 agent 出动”。

### 触发机制

OMO 的 `src/hooks/keyword-detector/hook.ts` 在 `chat.message` 阶段检查用户消息。如果检测到它自己的单 agent 模式触发词，就把对应工作协议文本插入同一条用户消息之前：

```txt
<single-agent-work-mode>...</single-agent-work-mode>
---
原始用户请求
```

这不是另起一个 planner，也不是 Vela 代替 OpenCode 调模型。它仍然是同一个 OpenCode session、同一个 primary agent，只是被注入了一套工作协议。

### 单 agent 工作协议

OMO 单 agent 模式 prompt 的核心要求可以概括为：

- 精准理解用户真实意图。
- 先探索代码库，再判断歧义。
- 如果探索后仍不明确，说明解释并继续，只有必要时才问用户。
- 简单任务自己做，复杂任务才考虑 delegation。
- 所有生产变更必须 TDD：先 RED，再 GREEN，再真实表面验证。
- 任务开始时建立 durable notepad，记录 Plan、Scenarios、Now、Todo、Findings、Learnings。
- 完成必须有证据：测试、真实表面、构建、诊断、回归。

这和 Vela 现状的差距很大。Vela 目前更像“API 发一个 planning prompt，希望模型输出计划”，而不是“同一个 OpenCode agent 在真实工具环境里执行一套可验证工作协议”。

### 不该照抄的部分

OMO 单 agent 模式 prompt 里包含大量对 task/explore/librarian/oracle 的 delegation 建议。Vela 第一阶段不应照搬成多 agent 编排。正确做法是保留协议精神：

- 先探索；
- 有场景契约；
- 有 durable notepad；
- 有 TDD；
- 有真实表面验证；
- 有完成证据；
- delegation 只是可选能力，不是 P0 架构基础。

## Superpowers 的可迁移部分

Superpowers 更像方法论，不是产品表面。它对 Vela 的启发是：不要让 agent 自由发挥到“看起来完成”，而要让每一步都有 gate。

### Brainstorming

Superpowers 的 brainstorming hard gate 是：设计未通过用户认可前，不得实现。这直接对应 Vela 的 planning 质量问题：

- 不应把提示词原样展示成计划。
- 不应让用户确认一份没有仓库证据的计划。
- 不应在计划还含糊时进入实现。

Vela 应把这个转化为 artifact gate：计划必须包含目标、边界、文件证据、验证方式、风险和需要用户确认的问题。

### Writing Plans

Superpowers 的 plan 要求是让“几乎没有上下文的工程师”也能执行：

- 精确文件；
- 精确步骤；
- 精确测试；
- 精确验收；
- 无 TBD、TODO、类似“添加适当错误处理”的空话。

Vela 的 `plan.md` 不需要完全写成 Superpowers 实施计划，但至少要达到：

- 用户看得懂；
- 工程目标明确；
- 修改面明确；
- 验证命令明确；
- 风险和未知数明确。

### TDD 和验证

Superpowers 和 OMO 单 agent 模式都强调 RED -> GREEN -> SURFACE。对 Vela 来说，这意味着执行阶段不能只收集 agent 的自述：

- 真实 diff；
- 测试命令及退出码；
- 构建或 lint 结果；
- 必要时浏览器/CLI/API 的真实表面证据；
- Vela 自己运行 verifier，而不是完全信任 OpenCode 总结。

## OMO 多 agent 中可学习但不应先实现的部分

OMO 多 agent 工作流仍然有可学习价值，但它应该是 Vela 后续增强，不是当前基础抽象。

### Prometheus 的价值

Prometheus 的价值不是“多一个 agent 名字”，而是计划质量：

- 先调查；
- 能采访用户；
- 能持续维护 draft；
- 能写最终 plan；
- 能要求 critic 检查；
- 只允许写 `.omo/**/*.md`，不允许实现。

Vela 可学习的是 planner artifact 的质量标准，而不是立即复制一个独立 planner runtime。

### Metis / Momus 的价值

Metis 和 Momus 的价值是“计划审查”和“缺口发现”：

- 用户意图是否完整；
- 计划是否跳步；
- 验证是否充分；
- 风险是否明确。

Vela P0 可以先用 deterministic gate 做这些检查；模型 critique 可以作为 P1 增强。

### `/start-work` 的价值

`/start-work` 的价值是从 plan 到 execution 的明确切换。但如果 Vela 第一阶段采用单 agent 任务工作流，就不需要先做完整的 `@plan -> /start-work` 双阶段。更合适的路径是：

```txt
同一个 OpenCode session
  -> Vela 单 agent 任务协议要求先产出/更新 plan artifact
  -> 用户确认关键问题或计划边界
  -> 同一个 agent 继续执行
```

未来需要更高精度时，再引入 Prometheus 风格的计划专用模式。

## OpenCode 扩展点依据

Context7 的 OpenCode 文档和本地 OMO 实现共同说明：

- agent 可以通过 `opencode.json` 或 agent markdown 配置 prompt、model、permission、tools。
- plugin 可以通过 `chat.message` 修改进入模型的消息。
- plugin 可以通过 `tool.execute.before` 在工具执行前检查或修改参数。
- custom tools 可以在 plugin 中注册，供模型和内置工具一起调用。

因此，Vela 的正确实现边界是：

- 用 OpenCode session 承载真实运行；
- 用 Vela-owned OpenCode profile 隔离配置；
- 用 plugin/hook 注入 Vela 单 agent 任务协议；
- 用 hook 做安全边界和 artifact 同步；
- 用 Vela API 做 task lifecycle、artifact index、gate、verifier、PR。

不要在 Vela API 里重写模型循环、重写工具事件、重写 planner/executor runtime。

## 对 Vela 当前设计的纠偏

当前已有文档中“一个 task = 一个 worktree = 一个 OpenCode primary session lineage”的方向是对的。但 artifact 和 planning 的描述还残留了过度设计倾向：

- 不应要求模型机械填写 `plan/context/questions/evidence` 四个伪 API 文件。
- 不应让 Vela API 预创建文件后期待模型照做。
- 不应把提问系统降级成写 `questions.md`。
- 不应隐藏真实工具面，导致模型调用 `write` / `Bash` 报 unavailable。
- 不应先做 planner/executor 双 agent，再回头修单 agent 基线。

已确认的 P0 纠偏为：

```txt
.vela/tasks/<taskId>/
  notepad.md    # durable 工作记忆：Plan / Scenarios / Now / Todo / Findings / Learnings
  plan.md       # 用户可读计划：目标、边界、文件、步骤、验证、风险
  evidence.md   # 验证与运行证据：RED/GREEN/SURFACE/verifier/PR
```

不再保留 `plan/context/questions/evidence` 四文件设计作为默认方向。它是未被验证的自研抽象，容易把 OpenCode 原生提问和运行态降级成模型填表。问题应优先走 OpenCode 原生 Question、permission 和 steering 机制；仓库上下文与问题结论可以写入 `notepad.md` / `plan.md`，但不再单独设计 `context.md` / `questions.md` 作为 P0 artifact。

## 给后续开发的原则

1. 先把单 agent 做好，再谈多 agent。
2. Vela 不拥有模型循环，OpenCode 拥有运行态。
3. Vela 不把工具藏到模型看不见；用 hook 和 permission 做边界。
4. artifact 是工作记忆和验收证据，不是伪造的聊天 UI。
5. 计划必须来自真实仓库探索，不能只是提示词模板输出。
6. 用户看到的是中文产品工作流，不是 raw prompt、provider 状态、OpenCode 内部 id。
7. 任何完成态都必须有真实 diff 和 Vela-owned verifier 证据。
8. 多 agent 只作为后续可选加速和审查，不作为 MVP 基础抽象。
9. 任务页二开必须经过视觉验收；在后端抽象正确前，不添加未经验证的悬浮窗或临时控件。

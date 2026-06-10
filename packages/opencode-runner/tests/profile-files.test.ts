import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildVelaOpenCodeProfileFiles,
  VELA_PILOT_AGENT,
  VELA_REVIEWER_AGENT,
  VELA_EXPLORER_AGENT,
  VELA_PLANNER_AGENT
} from "../src/index.js";

function writePlan(worktree: string, content = "# Plan\n\n<!-- vela:plan-ready -->\n") {
  mkdirSync(join(worktree, ".vela"), { recursive: true });
  writeFileSync(join(worktree, ".vela", "plan.md"), content);
}

function writePrHandoff(worktree: string, content = "# PR\n\n## 验证\n- pnpm test passed\n") {
  mkdirSync(join(worktree, ".vela"), { recursive: true });
  writeFileSync(join(worktree, ".vela", "pr.md"), content);
}

async function markDeliveryFromQuestion(hooks: Record<string, (input: unknown) => Promise<unknown>>, sessionID: string) {
  await hooks["event"]({
    event: {
      type: "question.replied",
      properties: {
        sessionID,
        requestID: "que_plan_decision",
        answers: [["执行计划"]]
      }
    }
  });
  await hooks["tool.execute.before"](
    { tool: "skill", sessionID, callID: "call_executing_plans_skill" },
    { args: { name: "superpowers/executing-plans" } }
  );
  await hooks["tool.execute.before"](
    { tool: "skill", sessionID, callID: "call_tdd_skill" },
    { args: { name: "superpowers/test-driven-development" } }
  );
}

describe("Vela OpenCode profile files", () => {
  it("defines Pilot, legacy planner, vendored Superpowers skills, and plugin files without build-plan", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const config = JSON.parse(files.find((file) => file.path === "opencode.json")!.content);
    const paths = files.map((file) => file.path);

    expect(config.agent[VELA_PLANNER_AGENT].mode).toBe("primary");
    expect(config.agent.plan.hidden).toBe(true);
    expect(config.agent.build.hidden).toBe(true);
    expect(config.agent[VELA_PLANNER_AGENT].hidden).toBeUndefined();
    expect(config.agent["vela-build"]).toBeUndefined();
    expect(config.command).toBeUndefined();
    expect(config.plugin).toEqual(["./plugins/vela-workflow.mjs"]);
    expect(JSON.stringify(config)).not.toContain("github.com/obra/superpowers");
    expect(paths).toContain("agents/vela-plan.md");
    expect(paths).not.toContain("agents/vela-build.md");
    expect(paths).not.toContain("commands/build-plan.md");
    expect(paths).toContain("skills/superpowers/using-superpowers/SKILL.md");
    expect(paths).toContain("skills/superpowers/brainstorming/SKILL.md");
    expect(paths).toContain("skills/superpowers/writing-plans/SKILL.md");
    expect(paths).toContain("skills/superpowers/executing-plans/SKILL.md");
    expect(paths).toContain("skills/superpowers/test-driven-development/SKILL.md");
    expect(paths).toContain("skills/superpowers/writing-skills/SKILL.md");
  });

  it("defines Vela Pilot as the default single-worker agent while keeping only the legacy planner profile", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const config = JSON.parse(files.find((file) => file.path === "opencode.json")!.content);
    const agentNames = Object.keys(config.agent);

    expect(agentNames.slice(0, 6)).toEqual(["plan", "build", VELA_PILOT_AGENT, VELA_PLANNER_AGENT, VELA_REVIEWER_AGENT, VELA_EXPLORER_AGENT]);
    expect(config.agent[VELA_PILOT_AGENT]).toMatchObject({
      mode: "primary",
      prompt: "{file:./agents/vela-pilot.md}",
      permission: {
        bash: "allow",
        edit: "allow",
        write: "allow",
        question: "allow",
        skill: "allow",
        task: {
          [VELA_EXPLORER_AGENT]: "allow",
          [VELA_REVIEWER_AGENT]: "allow",
          "*": "deny"
        }
      }
    });
    expect(config.agent[VELA_PILOT_AGENT].hidden).toBeUndefined();
    expect(config.agent[VELA_PLANNER_AGENT]).toBeDefined();
    expect(config.agent[VELA_REVIEWER_AGENT]).toBeDefined();
    expect(config.agent[VELA_EXPLORER_AGENT]).toBeDefined();
    expect(config.agent["vela-build"]).toBeUndefined();
    expect(files.map((file) => file.path)).toContain("agents/vela-pilot.md");
  });

  it("defines dedicated hidden OpenCode subagent profiles for review and exploration", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const config = JSON.parse(files.find((file) => file.path === "opencode.json")!.content);
    const paths = files.map((file) => file.path);
    const reviewer = files.find((file) => file.path === "agents/vela-reviewer.md")!.content;
    const explorer = files.find((file) => file.path === "agents/vela-explorer.md")!.content;

    expect(config.agent[VELA_REVIEWER_AGENT]).toMatchObject({
      mode: "subagent",
      hidden: true,
      prompt: "{file:./agents/vela-reviewer.md}",
      permission: {
        bash: "deny",
        edit: "deny",
        write: "deny",
        question: "deny",
        skill: "deny",
        task: "deny",
        external_directory: "deny"
      }
    });
    expect(config.agent[VELA_EXPLORER_AGENT]).toMatchObject({
      mode: "subagent",
      hidden: true,
      prompt: "{file:./agents/vela-explorer.md}",
      permission: {
        bash: "deny",
        edit: "deny",
        write: "deny",
        question: "deny",
        skill: "deny",
        task: "deny",
        external_directory: "deny"
      }
    });
    expect(paths).toContain("agents/vela-reviewer.md");
    expect(paths).toContain("agents/vela-explorer.md");
    expect(reviewer).toContain("只读计划审查");
    expect(reviewer).toContain("不要拼接或臆测绝对 worktree 路径");
    expect(reviewer).toContain("Critical / Important / Minor");
    expect(reviewer).toContain("OKAY");
    expect(reviewer).toContain("REJECTED");
    expect(reviewer).toContain("不能修改文件");
    expect(explorer).toContain("只读探索");
    expect(explorer).toContain("不要拼接或臆测绝对 worktree 路径");
    expect(explorer).toContain("模块地图");
    expect(explorer).toContain("潜在测试入口");
    expect(`${reviewer}\n${explorer}`).not.toMatch(/Momus|Metis|Motis|OMO/i);
  });

  it("defines the default Pilot around the Vela Delivery Method instead of a runtime Superpowers chain", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const paths = files.map((file) => file.path);
    const pilot = files.find((file) => file.path === "agents/vela-pilot.md")!.content;

    expect(paths).not.toEqual(expect.arrayContaining(["skills/vela-task-routing.md", "skills/vela-step-discipline.md"]));
    expect(pilot).toContain("OpenCode 负责运行时。Vela 负责投影任务状态");
    expect(pilot).toContain("高标准计划审查属于 agent 能力");
    expect(pilot).toContain("## Vela 交付方法");
    expect(pilot).toContain("## 意图门禁");
    expect(pilot).toContain("## 提问门禁");
    expect(pilot).toContain("## 计划契约");
    expect(pilot).toContain("## 语言与交付写作");
    expect(pilot).toContain("默认使用中文");
    expect(pilot).toContain("commit message 和公共 PR 描述默认使用中文");
    expect(pilot).toContain("公共 PR 描述");
    expect(pilot).toContain("代码标识符");
    expect(pilot).toContain("代码注释遵循目标仓库本地规范");
    expect(pilot).toContain("仓库规范可以决定 type、scope、大小写和格式");
    expect(pilot).toContain("不能覆盖中文规则");
    expect(pilot).not.toContain("fix: 中文标题");
    expect(pilot).not.toContain("feat: 中文标题");
    expect(pilot).toContain("不得包含 Vela task id");
    expect(pilot).toContain("agent 的文字不是状态事实");
    expect(pilot).toContain("OpenCode 事件、worktree artifact 和 git 事实");
    expect(pilot).toContain("一个主 OpenCode session 链路");
    expect(pilot).toContain("`.vela/pr.md` 是 Vela 的 PR handoff artifact，不是 GitHub PR");
    expect(pilot).not.toContain("Sisyphus");
    expect(pilot).toContain("如果用户消息以 `vela:` 或 `vela ` 开头");
    expect(pilot).toContain("只在绑定任务 worktree 内编辑");
    expect(pilot).toContain("OpenCode 工具名是 `question`");
    expect(pilot).toContain("每个 option 对象必须同时包含 `label` 和非空 `description`");
    expect(pilot).toContain("普通 assistant 文本不是合法等待状态");
    expect(pilot).toContain("问一组短而聚焦的问题");
    expect(pilot).toContain("一个产品歧义对应 `questions` 数组里的一个 question item");
    expect(pilot).toContain("不要把多个决策打包进一个“推荐方案”选项");
    expect(pilot).toContain("把推荐项放在第一位且在 label 中标注 `(Recommended)`");
    expect(pilot).toContain("允许继续问下一批");
    expect(pilot).toContain("提问必须面向 PM");
    expect(pilot).toContain("提问前先做 owner check");
    expect(pilot).toContain("`user-owned` 和 `agent-owned`");
    expect(pilot).toContain("不要问“POST/DELETE 还是 toggle 端点”");
    expect(pilot).toContain("点赞 API 路由风格");
    expect(pilot).toContain("产品语义、用户可见行为、验收标准");
    expect(pilot).toContain("不要问 PM 选择后端路由名");
    expect(pilot).toContain("数据库/表/字段/迁移形状");
    expect(pilot).toContain("controller/model/service 组织或测试实现方式");
    expect(pilot).toContain("这些是 agent 拥有的工程决策");
    expect(pilot).toContain("写入 `.vela/plan.md` 的技术假设或 `[仓库约束]` 证据");
    expect(pilot).toContain("把它翻译成产品问题再问");
    expect(pilot).toContain("用户是否需要在评论响应中看到自己的点赞状态");
    expect(pilot).toContain("而不是问“后端响应要不要加布尔字段”");
    expect(pilot).toContain("API 默认值、权限可见性、状态互转、跳转目的地、必填校验、迁移语义、展示位置、展示阈值、文案和验收标准");
    expect(pilot).toContain("不能写成低风险假设后 plan-ready");
    expect(pilot).toContain("复杂 L2 需求或产品语义");
    expect(pilot).toContain("不能用“保守”“低风险”“常规”自判通过");
    expect(pilot).toContain("不要问用户是否 commit、是否拆分 commit、是否写 `.vela/pr.md`");
    expect(pilot).toContain("`.vela/plan.md`");
    expect(pilot).toContain("`.vela/pr.md`");
    expect(pilot).toContain("验证命令和预期结果");
    expect(pilot).toContain("Vela 不会发送单独的执行 continuation prompt");
    expect(pilot).toContain("返回 `执行计划`，你必须在同一个 session 里自己继续执行");
    expect(pilot).toContain("不要包含长执行流水");
    expect(pilot).toContain("不要问是否写计划");
    expect(pilot).toContain("规划阶段不要只回复计划正文");
    expect(pilot).toContain("如果不需要提问，必须先创建或更新 `.vela/plan.md`");
    expect(pilot).toContain("如果还没写入 `.vela/plan.md`，不要说计划已经生成");
    expect(pilot).toContain("合理默认值只允许用于不会改变代码形状、测试、契约或用户可见行为的细节");
    expect(pilot).not.toContain("简单且无歧义的维护工作可以采用合理默认值继续");
    expect(pilot).toContain("加载 compact `superpowers/brainstorming`");
    expect(pilot).toContain("加载 compact `superpowers/brainstorming` -> Gate 1 探索策略");
    const planContract = pilot.slice(pilot.indexOf("## 计划契约"), pilot.indexOf("## 计划后置决策门禁"));
    expect(planContract).toContain("必须先用 OpenCode 原生 skill 工具加载 compact `superpowers/brainstorming`");
    expect(planContract).toContain("加载后先完成任务阅读和 Gate 1");
    expect(planContract).toContain("Gate 1 后完成仓库探索、PM-facing 澄清和来源审计");
    expect(planContract).toContain("确认没有阻塞澄清后，才加载 compact `superpowers/writing-plans`");
    expect(planContract.indexOf("superpowers/brainstorming")).toBeLessThan(planContract.indexOf("superpowers/writing-plans"));
    expect(planContract).not.toContain("加载 compact `superpowers/writing-plans`。新功能");
    expect(pilot).toContain("任务阅读、任务理解、澄清审计、决策来源清单");
    expect(pilot).toContain("澄清审计必须说明");
    expect(pilot).toContain("每个已确认决策必须内联标注来源");
    expect(pilot).toContain("`[需求原文]` 必须能对应用户真实写出的词句");
    expect(pilot).toContain("不要把自己补出的产品策略贴成 `[需求原文]`");
    expect(pilot).toContain("计划 ready 前逐条做澄清审计和来源审计");
    expect(pilot).toContain("`已确认决策` 或 `决策来源清单` 里不得出现 `[低风险假设]`");
    expect(pilot).toContain("不能用“常规语义”“自然放置”“标准体验”冒充仓库事实");
    expect(pilot).toContain("纯内部代码形状、测试组织、DB/路由实现由 agent 根据仓库约束决定");
    expect(pilot).toContain("会改变公开契约、权限、用户可见跳转、状态流转、校验、迁移、展示位置、展示阈值、文案或验收");
    expect(pilot).toContain("没有现成 controller/component 测试基础设施不等于没有可行测试面");
    expect(pilot).toContain("只有所有会改变实现或验收的决策都有来源时");
    expect(pilot).toContain("## 计划后置决策门禁");
    expect(pilot).toContain("superpowers/writing-plans");
    expect(pilot).toContain("superpowers/brainstorming");
    expect(pilot).toContain("header: `Vela 下一步`");
    expect(pilot).toContain("question: `计划已生成，下一步怎么处理？`");
    expect(pilot).toContain("label: `执行计划`");
    expect(pilot).toContain("label: `请求高标准审查`");
    expect(pilot).toContain("label: `修改计划`");
    expect(pilot).toContain("调用计划后置 `question` 前必须重新读取 `.vela/plan.md`");
    expect(pilot).toContain("没有 marker 时继续澄清或修订计划");
    expect(pilot).toContain("## Gate 1: 仓库探索前的探索策略");
    expect(pilot).toContain("label: `启用只读并行探索`");
    expect(pilot).toContain("启动 2-4 个只读子代理并行梳理模块");
    expect(pilot).toContain("在任何仓库探索、读取、搜索或列目录前");
    expect(pilot).toContain("不要先 read/search/ls/grep 后再问 Gate 1");
    expect(pilot).toContain("必须先加载 compact `superpowers/brainstorming` 作为规划方法论");
    expect(pilot).toContain("不要执行该 skill 中的仓库探索步骤，直到 Gate 1 已完成");
    expect(pilot).toContain('subagent_type: "vela-explorer"');
    expect(pilot).toContain("少于 2 个不算并行，多于 4 个属于浪费");
    expect(pilot).toContain("空结果、只有错误、缺少模块地图/候选文件/测试入口，或子会话出现权限/工具错误，都不算可用探索报告");
    expect(pilot).toContain("可用 `vela-explorer` 报告少于 2 个");
    expect(pilot).toContain("后端/数据契约、前端入口/UI 状态、测试/验证边界、风险/未知项");
    expect(pilot).toContain("OpenCode 原生 `task` 工具开一个只读审查子代理");
    expect(pilot).toContain('subagent_type: "vela-reviewer"');
    expect(pilot).toContain("不得自行扮演审查子代理");
    expect(pilot).toContain("没有 `task` 工具返回的审查结果");
    expect(pilot).toContain("返回空 `<task_result>`、缺少 `OKAY`/`REJECTED`");
    expect(pilot).not.toMatch(/Momus|Metis|Motis|OMO/i);
    expect(pilot).toContain("`OKAY` 或 `REJECTED`");
    expect(pilot).toContain("立即加载 compact `superpowers/executing-plans`");
    expect(pilot).toContain("不要等待另一个 Vela prompt");
    expect(pilot).not.toContain("using the execution continuation prompt");
    expect(pilot).not.toContain("before Vela steers");
    expect(pilot).not.toContain("stage-disclosed");
    expect(pilot).not.toContain("superpowers/using-superpowers");
    expect(pilot).not.toContain("superpowers/test-driven-development");
    expect(pilot).not.toContain("superpowers/verification-before-completion");
    expect(pilot).not.toContain("REQUIRED SUB-SKILL");
    expect(pilot).not.toContain("/build-plan");
    expect(pilot).not.toContain("legacy Vela Build");
    expect(pilot).not.toContain("TodoWrite");
    expect(pilot).not.toContain("workflow plugin blocks");
    expect(pilot).not.toContain("CLEARANCE CHECKLIST");
    expect(pilot).not.toContain("Question({");
  });

  it("requires all four Pilot question gates as observable OpenCode question events", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const pilot = files.find((file) => file.path === "agents/vela-pilot.md")!.content;
    const verification = files.find((file) => file.path === "skills/superpowers/verification-before-completion/SKILL.md")!.content;

    for (const anchor of ["Gate 1", "Gate 2", "Gate 3", "Gate 4", "OpenCode `question`"]) {
      expect(pilot).toContain(anchor);
    }
    for (const label of [
      "label: `启用只读并行探索`",
      "label: `单 agent 探索`",
      "label: `执行计划`",
      "label: `请求高标准审查`",
      "label: `修改计划`"
    ]) {
      expect(pilot).toContain(label);
    }
    expect(pilot).toContain('subagent_type: "vela-explorer"');
    expect(pilot).toContain('subagent_type: "vela-reviewer"');
    expect(pilot).toContain("Gate 1 必须发生在任何仓库探索、读取、搜索或列目录前");
    expect(pilot).toContain("不要先 read/search/ls/grep 后再问 Gate 1");
    expect(pilot).toContain("必须先加载 compact `superpowers/brainstorming` 作为规划方法论");
    expect(pilot).toContain("PM-facing");
    expect(pilot).toContain("普通 assistant 文本不能替代");
    expect(pilot).not.toContain("可以先用 OpenCode 原生 `question` 问用户是否启用只读并行探索");

    expect(verification).toContain("Gate 4");
    expect(verification).toContain("OpenCode `question`");
    for (const label of ["label: `沉淀为 skill`", "label: `不沉淀`"]) {
      expect(verification).toContain(label);
    }
    expect(verification).toContain(".vela/skill-proposal.md");
    expect(verification).not.toContain("如果没有可复用内容，不要提问");
  });

  it("uses a Vela-owned plan contract without Superpowers plan boilerplate", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const pilot = files.find((file) => file.path === "agents/vela-pilot.md")!.content;

    expect(pilot).not.toContain("REQUIRED SUB-SKILL");
    expect(pilot).toContain("计划必须用中文");
    expect(pilot).toContain("checkbox");
    expect(pilot).toContain("验收行为");
    expect(pilot).not.toContain("schemaVersion");
    expect(pilot).not.toContain("verifyCommands");
  });

  it("vendors Superpowers routing with brainstorming before planning for behavior work", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const usingSuperpowers = files.find((file) => file.path === "skills/superpowers/using-superpowers/SKILL.md")!.content;

    expect(usingSuperpowers).toContain("规划阶段不要先写计划再补澄清");
    expect(usingSuperpowers).toContain("必须先使用 `superpowers/brainstorming`");
    expect(usingSuperpowers).toContain("再使用 `superpowers/writing-plans`");
    expect(usingSuperpowers.indexOf("superpowers/brainstorming")).toBeLessThan(
      usingSuperpowers.indexOf("superpowers/writing-plans")
    );
    expect(usingSuperpowers).not.toContain("必须追加 `superpowers/brainstorming`");
  });

  it("vendors a compact brainstorming skill with Vela question-tool gates", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const brainstorming = files.find((file) => file.path === "skills/superpowers/brainstorming/SKILL.md")!.content;

    expect(brainstorming).toContain("# 需求澄清");
    expect(brainstorming).toContain("硬性门禁：新功能、bug 修复、重构或行为变化");
    expect(brainstorming).toContain("任务阅读 -> Gate 1 探索策略 -> 仓库探索 -> Gate 2 PM-facing 澄清");
    expect(brainstorming).toContain("加载本 skill 不算仓库探索");
    expect(brainstorming).toContain("Gate 1 结束后再检查相关仓库上下文");
    expect(brainstorming).toContain("问题归属边界：仓库/系统事实");
    expect(brainstorming).not.toContain("Vela 适配版");
    expect(brainstorming).not.toContain("SP hard gate");
    expect(brainstorming).not.toContain("借鉴 OMO");
    expect(brainstorming).toContain("用户意图、产品语义、取舍、验收标准、默认行为、文案、展示位置、阈值");
    expect(brainstorming).toContain("`常规`、`标准`、`自然`、`符合语义`、`保守`、`体验更好` 都不是仓库约束");
    expect(brainstorming).toContain("提问必须面向 PM");
    expect(brainstorming).toContain("提问前先做 owner check");
    expect(brainstorming).toContain("一个产品歧义对应 `questions` 数组里的一个 question item");
    expect(brainstorming).toContain("不要把多个决策打包进一个“推荐方案”选项");
    expect(brainstorming).toContain("用一次 OpenCode 原生 `question` 工具传多个 question item");
    expect(brainstorming).toContain("`user-owned` 和 `agent-owned`");
    expect(brainstorming).toContain("不要问“POST/DELETE 还是 toggle 端点”");
    expect(brainstorming).toContain("点赞 API 路由风格");
    expect(brainstorming).toContain("不要问 PM 选择后端路由名");
    expect(brainstorming).toContain("数据库/表/字段/迁移形状");
    expect(brainstorming).toContain("controller/model/service 组织或测试实现方式");
    expect(brainstorming).toContain("这些是 agent 拥有的工程决策");
    expect(brainstorming).toContain("写入 `.vela/plan.md` 的技术假设或 `[仓库约束]` 证据");
    expect(brainstorming).toContain("把它翻译成产品问题再问");
    expect(brainstorming).toContain("不要把会改变产品语义的决策藏进假设");
    expect(brainstorming).toContain("API 默认值、权限可见性、跳转目的地、必填校验、迁移语义、展示位置、展示阈值、文案和验收标准");
    expect(brainstorming).toContain("不等于用户已确认");
    expect(brainstorming).toContain("写出任务阅读");
    expect(brainstorming).toContain("用一次 OpenCode 原生 `question` 工具传多个 question item");
    expect(brainstorming).toContain("可以继续问下一批");
    expect(brainstorming).toContain("不要通过这个 skill 写独立设计文档或 spec");
    expect(brainstorming).toContain("把已解决决策记录进 `.vela/plan.md`");
    expect(brainstorming).not.toContain("one question at a time");
    expect(brainstorming).not.toContain("User reviews design summary");
    expect(brainstorming).not.toContain("docs/superpowers/specs");
  });

  it("vendors a compact writing-plans skill with the Vela plan contract", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const writingPlans = files.find((file) => file.path === "skills/superpowers/writing-plans/SKILL.md")!.content;

    expect(writingPlans).toContain("# 编写计划");
    expect(writingPlans).toContain("在当前仓库 worktree cwd 下写唯一可执行 Vela 计划");
    expect(writingPlans).toContain("计划必须用中文");
    expect(writingPlans).toContain("任务阅读、任务理解、澄清审计、决策来源清单、低风险假设");
    expect(writingPlans).toContain("澄清审计必须说明");
    expect(writingPlans).toContain("`[需求原文]` 必须能对应用户真实写出的词句");
    expect(writingPlans).toContain("逐条做澄清审计和来源审计");
    expect(writingPlans).toContain("`已确认决策` 或 `决策来源清单` 里不得出现 `[低风险假设]`");
    expect(writingPlans).toContain("不能用“常规语义”“自然放置”“标准体验”冒充仓库事实");
    expect(writingPlans).toContain("精确文件、按顺序排列的 checkbox 步骤");
    expect(writingPlans).toContain("RED/GREEN 测试优先步骤");
    expect(writingPlans).toContain("没有现成 controller/component 测试基础设施不等于没有可行测试面");
    expect(writingPlans).toContain("不能作为唯一验证");
    expect(writingPlans).toContain("低风险假设不能包含会改变公开 API 默认值");
    expect(writingPlans).toContain("展示位置、展示阈值、文案或验收标准");
    expect(writingPlans).toContain("纯内部路由、DB、框架和测试组织由 agent 从仓库约束决定");
    expect(writingPlans).toContain("记录为技术假设");
    expect(writingPlans).toContain("写 marker 前自审计划");
    expect(writingPlans).toContain("是否有确认决策混入低风险假设");
    expect(writingPlans).toContain("不要写 TBD、TODO");
    expect(writingPlans).toContain("只有计划可执行时才追加 `<!-- vela:plan-ready -->`");
    expect(writingPlans).not.toContain("REQUIRED SUB-SKILL");
    expect(writingPlans).not.toContain("subagent-driven-development");
    expect(writingPlans).not.toContain("docs/superpowers/plans");
  });

  it("vendors a compact executing-plans skill for the agent-managed execution phase", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const executingPlans = files.find((file) => file.path === "skills/superpowers/executing-plans/SKILL.md")!.content;

    expect(executingPlans).toContain("# 执行计划");
    expect(executingPlans).toContain("在当前 Vela worktree 和同一个 OpenCode session 中执行 `.vela/plan.md`");
    expect(executingPlans).toContain("加载并遵循 `superpowers/test-driven-development`");
    expect(executingPlans).toContain("缺少必要 RED/GREEN 覆盖");
    expect(executingPlans).toContain("如果用户拒绝测试豁免");
    expect(executingPlans).toContain("必须回到执行并补可跟踪测试文件");
    expect(executingPlans).toContain("不能结束任务、写 `.vela/pr.md` 或声称完成");
    expect(executingPlans).toContain("先用 `superpowers/systematic-debugging`");
    expect(executingPlans).toContain("任何完成声明、commit 或 PR handoff 前");
    expect(executingPlans).toContain("自己选择本地 commit 策略、创建本地 commit，然后写 `.vela/pr.md`");
    expect(executingPlans).toContain("确认 Vela 已投影到 `pr_ready`");
    expect(executingPlans).toContain("默认一个内聚 commit");
    expect(executingPlans).toContain("不要切换 agent、创建另一个 worktree、push、merge 或创建 GitHub PR");
    expect(executingPlans).toContain("遇到阻塞时使用 OpenCode 原生 `question`");
    expect(executingPlans).not.toContain("test design is non-trivial");
    expect(executingPlans).not.toContain("subagent-driven-development");
    expect(executingPlans).not.toContain("finishing-a-development-branch");
  });

  it("vendors a Vela TDD skill based on upstream Superpowers hard gates", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const tdd = files.find((file) => file.path === "skills/superpowers/test-driven-development/SKILL.md")!.content;

    expect(tdd).toContain("先写测试，确认它因为预期原因失败");
    expect(tdd).toContain("没有先失败的测试，就不要写生产行为代码");
    expect(tdd).toContain("新功能、bug 修复、重构和行为变化");
    expect(tdd).toContain("测试必须写入当前仓库内的测试文件");
    expect(tdd).toContain("能在 `git diff --name-only` 中看到");
    expect(tdd).toContain("必须创建最小可跟踪测试文件或 test seam");
    expect(tdd).toContain("用户通过 OpenCode 原生 `question` 明确豁免");
    expect(tdd).toContain("如果用户拒绝豁免");
    expect(tdd).toContain("继续寻找 test seam");
    expect(tdd).toContain("后端和前端行为变化各自需要覆盖");
    expect(tdd).toContain("没有后端 controller 测试基础设施");
    expect(tdd).toContain("没有前端组件测试基础设施");
    expect(tdd).toContain("不是自动例外");
    expect(tdd).toContain("不要用静态 grep、读源码或注释替代行为测试");
  });

  it("requires real surface QA before completion handoff", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const verification = files.find((file) => file.path === "skills/superpowers/verification-before-completion/SKILL.md")!.content;

    expect(verification).toContain("行为改变时测试是必要证据");
    expect(verification).toContain("跑一次手工 QA gate");
    expect(verification).toContain("浏览器 UI 用浏览器，API 用 HTTP 调用");
    expect(verification).toContain("必须列出新增或修改的测试文件");
    expect(verification).toContain("未新增可回归测试文件");
    expect(verification).toContain("必须引用用户通过 OpenCode `question` 明确豁免");
    expect(verification).toContain("如果用户拒绝测试豁免");
    expect(verification).toContain("不能写 `.vela/pr.md`");
    expect(verification).toContain("`.vela/*` 是 Vela 运行态 artifact");
    expect(verification).toContain("/api/tasks/<taskId>/artifact-gates/sync");
    expect(verification).toContain("`controls.canCreatePr` 为 true");
    expect(verification).toContain("不要把“代码和测试完成”说成 Vela 任务完成");
    expect(verification).toContain("必须用 OpenCode `question` 问用户是否沉淀为 skill");
    expect(verification).toContain("不阻塞 PR-ready 或 PR 创建");
    expect(verification).toContain("加载 `superpowers/writing-skills`");
    expect(verification).toContain("静态检查、grep、读源码或注释不是行为验证");
    expect(verification).toContain("报告未验证并解释阻塞");
    expect(verification).toContain("`.vela/pr.md` 的验证证据只能来自本次交付 session 真实运行过且通过的命令或表面 QA");
    expect(verification).toContain("没有运行就写 `Not verified: <原因>`");
    expect(verification).toContain("不得把计划中的命令或希望通过的命令写成已通过");
  });

  it("vendors a compact writing-skills skill for post-pr-ready context distillation", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const writingSkills = files.find((file) => file.path === "skills/superpowers/writing-skills/SKILL.md")!.content;

    expect(writingSkills).toContain("# 编写 Skills");
    expect(writingSkills).toContain("只有任务已经达到 Vela `pr_ready` 或 `pr_created`");
    expect(writingSkills).toContain("用户通过 OpenCode `question` 明确同意");
    expect(writingSkills).toContain("不是交付总结");
    expect(writingSkills).toContain("description` 只写触发条件");
    expect(writingSkills).toContain("`.vela/skill-proposal.md`");
    expect(writingSkills).toContain("/api/tasks/<taskId>/artifact-gates/sync");
    expect(writingSkills).toContain("不要直接调用 `/api/tasks/<taskId>/skill-proposals/promote`");
    expect(writingSkills).toContain("不要直接写工作树外目录");
    expect(writingSkills).toContain("不要把 `.vela/plan.md`");
  });

  it("discloses commit and PR title type rules only at completion time", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const verification = files.find((file) => file.path === "skills/superpowers/verification-before-completion/SKILL.md")!.content;

    expect(verification).toContain("`<type>: 中文标题`");
    expect(verification).toContain("`feat`、`fix`、`to`、`docs`、`style`、`refactor`、`perf`、`test`、`chore`、`revert`、`merge` 或 `sync`");
    expect(verification).toContain("`to` 只用于中间 diff");
    expect(verification).toContain("最终修复问题的提交用 `fix`");
    expect(verification).toContain("公共 PR 标题/正文");
  });

  it("requires the planner to ask the user what to do after a ready plan", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const planner = files.find((file) => file.path === "agents/vela-plan.md")!.content;

    expect(planner).toContain("追加 plan-ready marker 后，必须立即调用 OpenCode 原生 Question 工具");
    expect(planner).toContain("等待用户的计划后置决策回答");
    expect(planner).not.toContain("/build-plan");
    expect(planner).toContain("请求高标准审查");
    expect(planner).toContain("修改计划");
    expect(planner).not.toContain("Request Review");
    expect(planner).not.toContain("Revise Plan");
  });


  it("treats native OpenCode execute-plan question replies as the delivery transition", async () => {
    const taskId = "task-native-question-execute";
    const sessionID = "ses_native_question_execute";
    const root = mkdtempSync(join(tmpdir(), "vela-native-question-execute-"));
    const worktree = join(root, taskId);
    writePlan(
      worktree,
      [
        "# Plan",
        "",
        "Verification:",
        "- `pnpm test`",
        "- `pnpm build`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );
    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-native-question-execute.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    await hooks["event"]({
      event: {
        type: "question.replied",
        properties: {
          sessionID,
          requestID: "que_plan_decision",
          answers: [["执行计划"]]
        }
      }
    });
    await hooks["tool.execute.before"](
      { tool: "skill", sessionID, callID: "call_executing_plans_skill" },
      { args: { name: "superpowers/executing-plans" } }
    );
    await hooks["tool.execute.before"](
      { tool: "skill", sessionID, callID: "call_tdd_skill" },
      { args: { name: "superpowers/test-driven-development" } }
    );

    await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_source_edit" }, { args: { filePath: "src/app.ts" } });
    await hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_build", command: "pnpm build" }, { args: {} });
    await hooks["tool.execute.after"](
      { tool: "bash", sessionID, callID: "call_build", command: "pnpm build" },
      { args: {}, state: { structured: { exitCode: 0 } } }
    );

    await expect(hooks["event"]({ event: { type: "session.idle" } })).rejects.toThrow("Missing planned verification commands: pnpm test");
  });

  it("allows Vela Pilot worktree edits without phase-based write isolation", async () => {
    const taskId = "task-pilot";
    const sessionID = "ses_pilot";
    const root = mkdtempSync(join(tmpdir(), "vela-pilot-tool-guard-"));
    const worktree = join(root, taskId);
    mkdirSync(join(worktree, ".vela"), { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pilot.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_pilot_plan" },
        { args: { filePath: ".vela/plan.md", text: "# Draft plan\n" } }
      )
    ).resolves.toBeUndefined();

    await expect(
      hooks["tool.execute.before"](
        { tool: "edit", sessionID, callID: "call_pilot" },
        { args: { filePath: "src/app.ts" } }
      )
    ).resolves.toBeUndefined();
  });

  it("blocks Vela Pilot from writing Superpowers spec documents into the worktree", async () => {
    const taskId = "task-pilot-spec";
    const sessionID = "ses_pilot_spec";
    const root = mkdtempSync(join(tmpdir(), "vela-pilot-spec-guard-"));
    const worktree = join(root, taskId);
    mkdirSync(join(worktree, ".vela"), { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pilot-spec.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_pilot_spec" },
        { args: { filePath: "docs/superpowers/specs/2026-06-06-design.md", text: "# Spec\n" } }
      )
    ).rejects.toThrow("Vela Pilot 不得写 docs/superpowers/specs 文件");
  });

  it("requires TDD skill before code, test, or test config edits in delivery sessions", async () => {
    const taskId = "task-pilot-tdd";
    const sessionID = "ses_pilot_tdd";
    const root = mkdtempSync(join(tmpdir(), "vela-pilot-tdd-gate-"));
    const worktree = join(root, taskId);
    writePlan(worktree);
    writeFileSync(join(worktree, ".vela/agent-mode.json"), JSON.stringify({ agent: VELA_PILOT_AGENT }));

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pilot-tdd.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await expect(
        hooks["tool.execute.before"]({ tool: "write", sessionID, callID: "call_test_before_tdd" }, { args: { filePath: "src/app.test.ts" } })
      ).rejects.toThrow("写入代码、测试或测试配置前必须先加载 superpowers/test-driven-development");

      await expect(
        hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_pilot_edit" }, { args: { filePath: "src/app.ts" } })
      ).rejects.toThrow("写入代码、测试或测试配置前必须先加载 superpowers/test-driven-development");

      await hooks["tool.execute.before"](
        { tool: "skill", sessionID, callID: "call_exec_skill" },
        { args: { name: "superpowers/executing-plans" } }
      );
      await expect(
        hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_pilot_edit_without_tdd" }, { args: { filePath: "src/app.ts" } })
      ).rejects.toThrow("写入代码、测试或测试配置前必须先加载 superpowers/test-driven-development");

      await expect(
        hooks["tool.execute.before"](
          { tool: "edit", sessionID, callID: "call_test_config_without_tdd" },
          { args: { filePath: "vitest.config.js" } }
        )
      ).rejects.toThrow("写入代码、测试或测试配置前必须先加载 superpowers/test-driven-development");

      await hooks["tool.execute.before"](
        { tool: "skill", sessionID, callID: "call_tdd_skill" },
        { args: { name: "superpowers/test-driven-development" } }
      );

      await expect(
        hooks["tool.execute.before"]({ tool: "write", sessionID, callID: "call_pilot_test_write" }, { args: { filePath: "src/app.test.ts" } })
      ).resolves.toBeUndefined();

      await expect(
        hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_pilot_test_config" }, { args: { filePath: "vitest.config.js" } })
      ).resolves.toBeUndefined();

      await expect(
        hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_pilot_edit_after_tdd" }, { args: { filePath: "src/app.ts" } })
      ).resolves.toBeUndefined();
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("keeps delivery tool guards open after plugin reload by reading the Vela snapshot", async () => {
    const taskId = "task-from-directory";
    const sessionID = "ses_build_reloaded";
    const root = mkdtempSync(join(tmpdir(), "vela-pilot-delivery-tool-guard-reload-"));
    const worktree = join(root, taskId);
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-tool-guard-reload.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
    const originalApiUrl = process.env.VELA_API_URL;
    const calls: string[] = [];
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async (input: string) => {
          calls.push(String(input));
          return new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
      });
      await hooks["tool.execute.before"](
        { tool: "skill", sessionID, callID: "call_tdd_skill" },
        { args: { name: "superpowers/test-driven-development" } }
      );

      await expect(
        hooks["tool.execute.before"]({ tool: "write", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } })
      ).resolves.toBeUndefined();
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }

    expect(calls).toEqual(["http://vela.test/api/tasks/task-from-directory/snapshot"]);
  });

  it("uses Superpowers planning discipline instead of mandatory performative questions", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const planner = files.find((file) => file.path === "agents/vela-plan.md")!.content;

    expect(planner).toContain("superpowers/writing-plans");
    expect(planner).toContain("superpowers/brainstorming");
    const planningInstruction = planner.slice(planner.indexOf("规划前先判断任务类型"), planner.indexOf("Vela 适配"));
    expect(planningInstruction).toContain("先用 OpenCode 原生 skill 工具加载 `superpowers/brainstorming`");
    expect(planningInstruction).toContain("再加载 `superpowers/writing-plans`");
    expect(planningInstruction.indexOf("superpowers/brainstorming")).toBeLessThan(
      planningInstruction.indexOf("superpowers/writing-plans")
    );
    expect(planner).not.toContain("也加载 `superpowers/brainstorming`");
    expect(planner).toContain("OpenCode 工具名是 `question`；调用时传 `questions` 数组");
    expect(planner).toContain("不要把问题写成 markdown 再自己回答");
    expect(planner).not.toContain("at least ONCE");
    expect(planner).not.toContain("workflow plugin will BLOCK");
  });

  it("enforces honest verification in Pilot prompt and plugin", () => {
    const files = buildVelaOpenCodeProfileFiles();
    const pilot = files.find((file) => file.path === "agents/vela-pilot.md")!.content;
    const plugin = files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content;

    expect(pilot).toContain("立即加载 compact `superpowers/executing-plans`");
    expect(pilot).toContain("不要问用户是否 commit、是否拆分 commit、是否写 `.vela/pr.md`");

    expect(plugin).toContain("isVerificationCommand");
    expect(plugin).toContain("isTddGuardedEditPath");
    expect(plugin).toContain("写入代码、测试或测试配置前必须先加载 superpowers/test-driven-development");
    expect(plugin).not.toContain("isCompletionCommand");
    expect(plugin).not.toContain("你在未运行验证的情况下报告任务完成");
    expect(plugin).toContain("Vela 交付 session 在没有验证的情况下结束");
  });

  it("checks verification status on idle event and fails if edits exist but no verification was run", async () => {
    const taskId = "task-for-event-check";
    const sessionID = "ses_build_event";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-event-test-"));
    const worktree = join(root, taskId);
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-event.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      // Mark the same Pilot session as delivery.
      await markDeliveryFromQuestion(hooks, sessionID);

      // Simulate file edits
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } });

      // End session without verification -> should throw error and write flag file
      await expect(
        hooks["event"]({ event: { type: "session.idle" } })
      ).rejects.toThrow("Vela 交付 session 在没有验证的情况下结束");

      const flagPath = join(worktree, ".vela", "verification-status.json");
      expect(existsSync(flagPath)).toBe(true);
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("does not treat OpenCode complete events as delivery-terminal", async () => {
    const taskId = "task-for-non-terminal-complete";
    const sessionID = "ses_non_terminal_complete";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-non-terminal-complete-"));
    const worktree = join(root, taskId);
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-non-terminal-complete.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await markDeliveryFromQuestion(hooks, sessionID);
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_source_edit" }, { args: { filePath: "src/app.ts" } });

      await expect(hooks["event"]({ event: { type: "complete" } })).resolves.toBeUndefined();
      expect(existsSync(join(worktree, ".vela", "verification-status.json"))).toBe(false);
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("treats OpenCode session.status idle as delivery-terminal", async () => {
    const taskId = "task-for-session-status-idle";
    const sessionID = "ses_session_status_idle";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-session-status-idle-"));
    const worktree = join(root, taskId);
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-session-status-idle.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await markDeliveryFromQuestion(hooks, sessionID);
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_source_edit" }, { args: { filePath: "src/app.ts" } });

      await expect(
        hooks["event"]({
          event: {
            type: "session.status",
            properties: { sessionID, status: { type: "idle" } }
          }
        })
      ).rejects.toThrow("Vela 交付 session 在没有验证的情况下结束");

      const flagPath = join(worktree, ".vela", "verification-status.json");
      expect(JSON.parse(readFileSync(flagPath, "utf8"))).toMatchObject({
        taskId,
        reason: "Delivery session ended without running verification commands after code edits."
      });
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("requires delivery sessions to create a local commit before idle completion", async () => {
    const taskId = "task-for-commit-check";
    const sessionID = "ses_build_commit_check";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-commit-check-"));
    const worktree = join(root, taskId);
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-commit-check.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await markDeliveryFromQuestion(hooks, sessionID);
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_test_edit" }, { args: { filePath: "src/app.test.ts" } });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );

      await expect(hooks["event"]({ event: { type: "session.idle" } })).rejects.toThrow("没有本地 git commit");
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("marks verification stale immediately when files change after verification", async () => {
    const taskId = "task-for-stale-verification-check";
    const sessionID = "ses_stale_verification_check";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-stale-verification-"));
    const worktree = join(root, taskId);
    writePlan(worktree, "# Plan\n\nVerification:\n- `pnpm test`\n\n<!-- vela:plan-ready -->");

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-stale-verification.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await markDeliveryFromQuestion(hooks, sessionID);
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_source_edit" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );

      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_late_edit" }, { args: { filePath: "src/app.ts" } });

      const flagPath = join(worktree, ".vela", "verification-status.json");
      expect(JSON.parse(readFileSync(flagPath, "utf8"))).toMatchObject({
        verified: false,
        taskId,
        reason: "Files changed after verification."
      });
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("does not mark verification stale when post-delivery skill proposal changes", async () => {
    const taskId = "task-for-skill-proposal-runtime-artifact";
    const sessionID = "ses_skill_proposal_runtime_artifact";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-skill-proposal-"));
    const worktree = join(root, taskId);
    writePlan(worktree, "# Plan\n\nVerification:\n- `pnpm test`\n\n<!-- vela:plan-ready -->");

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-skill-proposal.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "pr_ready" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await markDeliveryFromQuestion(hooks, sessionID);
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_source_edit" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_commit", command: "git commit -m task" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      writePrHandoff(worktree);
      await hooks["tool.execute.after"]({ tool: "write", sessionID, callID: "call_pr_handoff" }, { args: { filePath: ".vela/pr.md" } });
      await hooks["tool.execute.after"](
        { tool: "write", sessionID, callID: "call_skill_proposal" },
        { args: { filePath: ".vela/skill-proposal.md" } }
      );

      const flagPath = join(worktree, ".vela", "verification-status.json");
      expect(JSON.parse(readFileSync(flagPath, "utf8"))).toMatchObject({
        verified: true,
        taskId,
        reason: "Delivery verification passed."
      });
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("marks delivery verification passed when delivery evidence is complete", async () => {
    const taskId = "task-for-passed-verification-check";
    const sessionID = "ses_passed_verification_check";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-passed-verification-"));
    const worktree = join(root, taskId);
    writePlan(worktree, "# Plan\n\nVerification:\n- `pnpm test`\n\n<!-- vela:plan-ready -->");
    writePrHandoff(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-passed-verification.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await markDeliveryFromQuestion(hooks, sessionID);
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_source_edit" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_commit", command: "git commit -m task" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );

      await expect(hooks["event"]({ event: { type: "session.idle" } })).resolves.toBeUndefined();
      const flagPath = join(worktree, ".vela", "verification-status.json");
      expect(JSON.parse(readFileSync(flagPath, "utf8"))).toMatchObject({
        verified: true,
        taskId,
        reason: "Delivery verification passed."
      });
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("marks delivery verification passed once commit, verification, and PR handoff are all present", async () => {
    const taskId = "task-for-final-pr-ready-verification";
    const sessionID = "ses_final_pr_ready_verification";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-final-pr-ready-"));
    const worktree = join(root, taskId);
    writePlan(worktree, "# Plan\n\nVerification:\n- `pnpm test`\n\n<!-- vela:plan-ready -->");

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-final-pr-ready.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await markDeliveryFromQuestion(hooks, sessionID);
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_source_edit" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_late_source_edit" }, { args: { filePath: "src/app.ts" } });
      const flagPath = join(worktree, ".vela", "verification-status.json");
      expect(JSON.parse(readFileSync(flagPath, "utf8"))).toMatchObject({
        verified: false,
        taskId,
        reason: "Files changed after verification."
      });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_final_test", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_commit", command: "git commit -m task" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );

      writePrHandoff(worktree);
      await hooks["tool.execute.after"]({ tool: "write", sessionID, callID: "call_pr_handoff" }, { args: { filePath: ".vela/pr.md" } });

      expect(JSON.parse(readFileSync(flagPath, "utf8"))).toMatchObject({
        verified: true,
        taskId,
        reason: "Delivery verification passed."
      });

      await expect(hooks["event"]({ event: { type: "session.idle" } })).resolves.toBeUndefined();
      expect(JSON.parse(readFileSync(flagPath, "utf8"))).toMatchObject({
        verified: true,
        taskId,
        reason: "Delivery verification passed."
      });
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("does not stale delivery verification when writing Vela PR handoff after tests", async () => {
    const taskId = "task-for-pr-handoff-artifact-write";
    const sessionID = "ses_pr_handoff_artifact_write";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-pr-artifact-write-"));
    const worktree = join(root, taskId);
    writePlan(worktree, "# Plan\n\nVerification:\n- `pnpm test`\n\n<!-- vela:plan-ready -->");

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pr-artifact-write.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await markDeliveryFromQuestion(hooks, sessionID);
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_source_edit" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.before"]({ tool: "write", sessionID, callID: "call_test_write" }, { args: { filePath: "src/app.test.ts" } });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_commit", command: "git commit -m task" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      await hooks["tool.execute.before"]({ tool: "write", sessionID, callID: "call_pr_handoff" }, { args: { filePath: ".vela/pr.md" } });
      writePrHandoff(worktree);

      await expect(hooks["event"]({ event: { type: "session.idle" } })).resolves.toBeUndefined();
      const flagPath = join(worktree, ".vela", "verification-status.json");
      expect(JSON.parse(readFileSync(flagPath, "utf8"))).toMatchObject({
        verified: true,
        taskId,
        reason: "Delivery verification passed."
      });
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("observes bash verification and commit from the real OpenCode hook argument shape", async () => {
    const taskId = "task-for-real-opencode-hook-shape";
    const sessionID = "ses_real_opencode_hook_shape";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-real-hook-shape-"));
    const worktree = join(root, taskId);
    writePlan(worktree, "# Plan\n\nVerification:\n- `pnpm test`\n\n<!-- vela:plan-ready -->");
    writePrHandoff(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-real-hook-shape.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    await markDeliveryFromQuestion(hooks, sessionID);
    await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_source_edit" }, { args: { filePath: "src/app.ts" } });
    await hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_test" }, { args: { command: "pnpm test" } });
    await hooks["tool.execute.after"](
      { tool: "bash", sessionID, callID: "call_test", args: { command: "pnpm test" } },
      { state: { structured: { exitCode: 0 } } }
    );
    await hooks["tool.execute.after"](
      { tool: "bash", sessionID, callID: "call_commit", args: { command: "git commit -m task" } },
      { state: { structured: { exitCode: 0 } } }
    );

    await expect(hooks["event"]({ event: { type: "session.idle" } })).resolves.toBeUndefined();
    const flagPath = join(worktree, ".vela", "verification-status.json");
    expect(JSON.parse(readFileSync(flagPath, "utf8"))).toMatchObject({
      verified: true,
      taskId,
      reason: "Delivery verification passed."
    });
  });

  it("accepts npx vitest run as all-test coverage for a planned npm test command", async () => {
    const taskId = "task-for-npx-vitest-equivalence";
    const sessionID = "ses_npx_vitest_equivalence";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-npx-vitest-"));
    const worktree = join(root, taskId);
    writePlan(worktree, "# Plan\n\nVerification:\n- `npm test`\n\n<!-- vela:plan-ready -->");
    writePrHandoff(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-npx-vitest.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);
    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    await markDeliveryFromQuestion(hooks, sessionID);
    await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_source_edit" }, { args: { filePath: "src/app.ts" } });
    await hooks["tool.execute.after"](
      { tool: "bash", sessionID, callID: "call_test", args: { command: "npx vitest run 2>&1 | tail -12" } },
      { state: { structured: { exitCode: 0 } } }
    );
    await hooks["tool.execute.after"](
      { tool: "bash", sessionID, callID: "call_commit", args: { command: "git commit -m task" } },
      { state: { structured: { exitCode: 0 } } }
    );

    await expect(hooks["event"]({ event: { type: "session.idle" } })).resolves.toBeUndefined();
  });

  it("requires delivery sessions to write the PR handoff after committing", async () => {
    const taskId = "task-for-pr-handoff-check";
    const sessionID = "ses_build_pr_handoff_check";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-pr-handoff-check-"));
    const worktree = join(root, taskId);
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-pr-handoff-check.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await markDeliveryFromQuestion(hooks, sessionID);
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_test_edit" }, { args: { filePath: "src/app.test.ts" } });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_commit", command: "git commit -m task" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );

      await expect(hooks["event"]({ event: { type: "session.idle" } })).rejects.toThrow("没有 .vela/pr.md");
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("blocks delivery questions that turn commit and PR handoff into user choices", async () => {
    const taskId = "task-for-delivery-question-check";
    const sessionID = "ses_build_delivery_question_check";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-delivery-question-check-"));
    const worktree = join(root, taskId);
    writePlan(worktree);

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-delivery-question-check.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await markDeliveryFromQuestion(hooks, sessionID);

      await expect(
        hooks["tool.execute.before"](
          { tool: "question", sessionID, callID: "call_delivery_question" },
          {
            args: {
              questions: [
                {
                  header: "交付",
                  question: "代码与测试都已完成、验证通过，下一步如何处理交付?",
                  options: [
                    { label: "提交并写 PRhandoff", description: "git add + 一个 feat commit，并写 .vela/pr.md" },
                    { label: "只提交不写 PRhandoff", description: "git add + 一个 feat commit，不写 .vela/pr.md。" },
                    { label: "保留不交付", description: "保持现状，不 commit 也不写 .vela/pr.md。" }
                  ]
                }
              ]
            }
          }
        )
      ).rejects.toThrow("Vela 交付阶段不得询问用户是否 commit 或是否写 .vela/pr.md");
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("allows ready plans without Vela-private workflow profile schemas", async () => {
    const taskId = "task-for-plan-without-private-schema";
    const sessionID = "ses_build_missing_test_warning";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-without-private-schema-"));
    const worktree = join(root, taskId);
    writePlan(
      worktree,
      [
        "# Plan",
        "",
        "- [x] Implement feature",
        "",
        "Verification:",
        "- `pnpm test`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-missing-test-warning.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await expect(markDeliveryFromQuestion(hooks, sessionID)).resolves.toBeUndefined();
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("requires delivery sessions to run all verification commands listed in the ready plan", async () => {
    const taskId = "task-for-planned-verification";
    const sessionID = "ses_build_planned_verify";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-planned-verification-"));
    const worktree = join(root, taskId);
    writePlan(
      worktree,
      [
        "# Plan",
        "",
        "Verification:",
        "- `pnpm test`",
        "- `pnpm build`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-planned-verification.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await markDeliveryFromQuestion(hooks, sessionID);
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_build_verify", command: "pnpm build" }, { args: {} });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_build_verify", command: "pnpm build" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );

      await expect(hooks["event"]({ event: { type: "session.idle" } })).rejects.toThrow("Missing planned verification commands: pnpm test");

      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_test_edit" }, { args: { filePath: "src/app.test.ts" } });
      await hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_test_verify", command: "pnpm test" }, { args: {} });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test_verify", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_commit", command: "git commit -m task" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      writePrHandoff(worktree);
      await expect(hooks["event"]({ event: { type: "session.idle" } })).resolves.toBeUndefined();
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("does not allow syntax checks to replace a failed test command with missing dependencies", async () => {
    const taskId = "task-for-failed-test";
    const sessionID = "ses_build_failed_test";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-failed-test-"));
    const worktree = join(root, taskId);
    writePlan(
      worktree,
      [
        "# Plan",
        "",
        "Verification:",
        "- `npm test`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-failed-test.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await markDeliveryFromQuestion(hooks, sessionID);
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_test", command: "npm test" }, { args: {} });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "npm test" },
        {
          args: {},
          state: {
            structured: { exitCode: 1 },
            error: "Error: Cannot find package 'jsdom'"
          }
        }
      );
      await hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_syntax", command: "node -c src/app.ts" }, { args: {} });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_syntax", command: "node -c src/app.ts" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );

      await expect(hooks["event"]({ event: { type: "session.idle" } })).rejects.toThrow("验证命令失败：npm test");
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("warns but does not block delivery idle completion when the Vela plan checklist was not updated", async () => {
    const taskId = "task-for-plan-checkbox";
    const sessionID = "ses_build_plan_checkbox";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-plan-checkbox-"));
    const worktree = join(root, taskId);
    mkdirSync(join(worktree, ".vela"), { recursive: true });
    const planPath = join(worktree, ".vela", "plan.md");
    writeFileSync(
      planPath,
      [
        "# Plan",
        "",
        "- [ ] Write test",
        "- [ ] Implement feature",
        "",
        "Verification:",
        "- `pnpm test`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-plan-checkbox.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const originalApiUrl = process.env.VELA_API_URL;
    process.env.VELA_API_URL = "http://vela.test/";
    try {
      const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
      const hooks = await plugin.default({
        directory: worktree,
        fetch: async () =>
          new Response(JSON.stringify({ task: { id: taskId, stage: "executing" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          })
      });

      await markDeliveryFromQuestion(hooks, sessionID);
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_build" }, { args: { filePath: "src/app.ts" } });
      await hooks["tool.execute.before"]({ tool: "edit", sessionID, callID: "call_test_edit" }, { args: { filePath: "src/app.test.ts" } });
      await hooks["tool.execute.before"]({ tool: "bash", sessionID, callID: "call_test", command: "pnpm test" }, { args: {} });
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_test", command: "pnpm test" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      await hooks["tool.execute.after"](
        { tool: "bash", sessionID, callID: "call_commit", command: "git commit -m task" },
        { args: {}, state: { structured: { exitCode: 0 } } }
      );
      writePrHandoff(worktree);
      await expect(hooks["event"]({ event: { type: "session.idle" } })).resolves.toBeUndefined();
      expect(readFileSync(join(worktree, ".vela", "workflow-warnings.json"), "utf8")).toContain("Vela 计划 checklist 未更新");
    } finally {
      if (originalApiUrl === undefined) delete process.env.VELA_API_URL;
      else process.env.VELA_API_URL = originalApiUrl;
    }
  });

  it("does not block plan writes with semantic confirmed-decision checks", async () => {
    const taskId = "task-for-question-check";
    const sessionID = "ses_plan_question";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-question-test-"));
    const worktree = join(root, taskId);
    mkdirSync(worktree, { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-question.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    await expect(
      hooks["tool.execute.before"](
        { tool: "write", sessionID, callID: "call_plan" },
        {
          args: {
            filePath: ".vela/plan.md",
            text: [
              "# Plan",
              "",
              "## 已确认决策",
              "",
              "- 只改文章详情页，不改列表页。",
              "",
              "<!-- vela:plan-ready -->",
              ""
            ].join("\n")
          }
        }
      )
    ).resolves.toBeUndefined();
  });

  it("warns but does not block plan-ready when material product decisions are hidden as low-risk assumptions", async () => {
    const taskId = "task-for-material-assumption-check";
    const sessionID = "ses_plan_material_assumption";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-material-assumption-test-"));
    const worktree = join(root, taskId);
    mkdirSync(join(worktree, ".vela"), { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-material-assumption.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    writeFileSync(
      join(worktree, ".vela", "plan.md"),
      [
        "# Article 草稿计划",
        "",
        "## 已确认决策",
        "",
        "- **[需求原文]** Article 增加 status 枚举。",
        "- 单篇草稿仅作者可访问。[仓库约束] 符合常规 draft 语义。",
        "- 仅在 updatedAt 与 createdAt 差异超过 60 秒时才展示最后编辑时间。[低风险假设]",
        "",
        "## 低风险假设",
        "",
        "- 草稿仅作者本人可见，其他用户访问详情返回 404。",
        "- 保存草稿后跳转到编辑页。",
        "",
        "<!-- vela:plan-ready -->",
        ""
      ].join("\n")
    );

    await expect(
      hooks["tool.execute.after"](
        { tool: "write", sessionID, callID: "call_plan_ready" },
        { args: { filePath: ".vela/plan.md" } }
      )
    ).resolves.toBeUndefined();

    const warningFile = join(worktree, ".vela", "workflow-warnings.json");
    expect(existsSync(warningFile)).toBe(true);
    expect(readFileSync(warningFile, "utf8")).toContain("疑似会改变实现或用户可见语义的低风险假设");
    expect(readFileSync(warningFile, "utf8")).toContain("最后编辑时间");
    expect(readFileSync(warningFile, "utf8")).toContain("常规 draft 语义");
  });

  it("deduplicates repeated workflow warnings by message", async () => {
    const taskId = "task-for-duplicate-workflow-warning";
    const sessionID = "ses_plan_duplicate_warning";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-warning-dedupe-test-"));
    const worktree = join(root, taskId);
    mkdirSync(join(worktree, ".vela"), { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-warning-dedupe.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    writeFileSync(
      join(worktree, ".vela", "plan.md"),
      [
        "# 草稿文章计划",
        "",
        "## 已确认决策",
        "",
        "- 单篇草稿仅作者可访问。[仓库约束] 符合常规 draft 语义。",
        "- 仅在 updatedAt 与 createdAt 差异超过 60 秒时才展示最后编辑时间。[低风险假设]",
        "",
        "<!-- vela:plan-ready -->",
        ""
      ].join("\n")
    );

    await hooks["tool.execute.after"](
      { tool: "write", sessionID, callID: "call_plan_ready_1" },
      { args: { filePath: ".vela/plan.md" } }
    );
    await hooks["tool.execute.after"](
      { tool: "write", sessionID, callID: "call_plan_ready_2" },
      { args: { filePath: ".vela/plan.md" } }
    );

    const warningFile = join(worktree, ".vela", "workflow-warnings.json");
    const warningPayload = JSON.parse(readFileSync(warningFile, "utf8"));

    expect(warningPayload.warnings.filter((warning: { message: string }) => warning.message.includes("低风险假设"))).toHaveLength(1);
  });

  it("does not warn on pure agent-owned route or DB implementation assumptions", async () => {
    const taskId = "task-for-agent-owned-implementation-assumption";
    const sessionID = "ses_plan_agent_owned_assumption";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-agent-owned-test-"));
    const worktree = join(root, taskId);
    mkdirSync(join(worktree, ".vela"), { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-agent-owned.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    writeFileSync(
      join(worktree, ".vela", "plan.md"),
      [
        "# Comment 点赞计划",
        "",
        "## 低风险假设",
        "",
        "- 新路由文件 `backend/routes/articles/likes.js`，遵循 `backend/routes/articles/favorites.js` 模式。",
        "- 点赞关联表命名 `CommentLikes`，与 `Favorites` 命名惯例一致。",
        "- Comment 关联名 `likedBy`，避免与 `favorites` 冲突。",
        "",
        "<!-- vela:plan-ready -->",
        ""
      ].join("\n")
    );

    await expect(
      hooks["tool.execute.after"](
        { tool: "write", sessionID, callID: "call_plan_ready" },
        { args: { filePath: ".vela/plan.md" } }
      )
    ).resolves.toBeUndefined();

    expect(existsSync(join(worktree, ".vela", "workflow-warnings.json"))).toBe(false);
  });

  it("warns but does not block complex plan-ready when no OpenCode question was observed", async () => {
    const taskId = "task-for-no-question-warning";
    const sessionID = "ses_plan_no_question";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-no-question-test-"));
    const worktree = join(root, taskId);
    mkdirSync(join(worktree, ".vela"), { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-no-question.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    writeFileSync(
      join(worktree, ".vela", "plan.md"),
      [
        "# Article 草稿计划",
        "",
        "## 澄清审计",
        "",
        "- 未提问：计划认为需求已覆盖。",
        "",
        "## 已确认决策",
        "",
        "- **[需求原文]** Article 增加 status 枚举。",
        "- **[仓库约束]** 公开列表默认过滤草稿。",
        "",
        "## 验收行为",
        "",
        "- 草稿不出现在公开列表；作者可在页面查看草稿。",
        "",
        "<!-- vela:plan-ready -->",
        ""
      ].join("\n")
    );

    await expect(
      hooks["tool.execute.after"](
        { tool: "write", sessionID, callID: "call_plan_ready" },
        { args: { filePath: ".vela/plan.md" } }
      )
    ).resolves.toBeUndefined();

    const warningFile = join(worktree, ".vela", "workflow-warnings.json");
    expect(existsSync(warningFile)).toBe(true);
    expect(readFileSync(warningFile, "utf8")).toContain("未观察到 OpenCode question");
  });

  it("does not warn about missing clarification when an OpenCode question was observed", async () => {
    const taskId = "task-for-question-observed";
    const sessionID = "ses_plan_question_observed";
    const root = mkdtempSync(join(tmpdir(), "vela-workflow-question-observed-test-"));
    const worktree = join(root, taskId);
    mkdirSync(join(worktree, ".vela"), { recursive: true });

    const files = buildVelaOpenCodeProfileFiles();
    const pluginFile = join(root, "vela-workflow-question-observed.mjs");
    writeFileSync(pluginFile, files.find((file) => file.path === "plugins/vela-workflow.mjs")!.content);

    const plugin = await import(`${pathToFileURL(pluginFile).href}?t=${Date.now()}`);
    const hooks = await plugin.default({ directory: worktree });

    await hooks["tool.execute.before"](
      { tool: "question", sessionID, callID: "call_question" },
      {
        args: {
          questions: [
            {
              question: "草稿是否只允许作者本人查看？",
              options: [{ label: "仅作者", description: "非作者不可见。" }]
            }
          ]
        }
      }
    );
    writeFileSync(
      join(worktree, ".vela", "plan.md"),
      [
        "# Article 草稿计划",
        "",
        "## 澄清审计",
        "",
        "- 已提问：草稿是否只允许作者本人查看？",
        "",
        "## 已确认决策",
        "",
        "- **[用户回答]** 草稿仅作者可见。",
        "",
        "## 验收行为",
        "",
        "- 草稿不出现在公开列表；作者可在页面查看草稿。",
        "",
        "<!-- vela:plan-ready -->",
        ""
      ].join("\n")
    );

    await expect(
      hooks["tool.execute.after"](
        { tool: "write", sessionID, callID: "call_plan_ready" },
        { args: { filePath: ".vela/plan.md" } }
      )
    ).resolves.toBeUndefined();

    expect(existsSync(join(worktree, ".vela", "workflow-warnings.json"))).toBe(false);
  });
});

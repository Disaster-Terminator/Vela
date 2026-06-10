# Agent Instructions

@/home/raystorm/.codex/RTK.md

## 工作原则

- 格局打开，改之前先想清楚正确抽象，避免在错误抽象上缝补。
- 如果用户中途插入新任务，先记录旧任务，避免遗忘。
- 用 Serena 帮助理解项目。
- 子代理默认只读；代码修改、架构判断、commit 由主代理负责。
- 低级并行脏活可以用 Retinue；复杂规划、架构和抽象决策不要交给低成本模型拍板。
- 除非用户主动提出，原则上不调用 Codex 子代理；确实需要高阶代理介入时先上浮确认。
- 大多数改动完成后应组织 commit 并推送，避免本地丢失。
- Python 默认用 `uv`，Node 默认用 `pnpm`。
- 优先使用 `rtk`、`rg`、`git`、`mv -f`、`cp -f`、`rm -rf` 等工具完成机械操作，避免手动重复劳动。

## bd

本项目用 **bd / beads** 做 issue 跟踪。开始处理正式事项前运行：

```bash
bd prime
```

常用命令：

```bash
bd ready
bd show <id>
bd update <id> --claim
bd close <id>
bd dolt pull
bd dolt push
```

规则：

- 用 `bd` 跟踪任务；不要用长期 markdown TODO 替代。
- 共享分支认领前先同步：`git pull --rebase`、`bd dolt pull`。
- 认领后及时 `bd dolt push`，避免多人碰撞。
- `.beads/issues.jsonl` 是被动导出，不是协作协议，不要提交。

## 收尾

结束一个可交付改动前：

1. 记录剩余问题到 bd。
2. 跑与改动匹配的质量门槛。
3. 更新或关闭 bd issue。
4. commit。
5. `git pull --rebase`。
6. `bd dolt push`。
7. `git push`。
8. 确认 `git status` 干净且分支已同步远端。

不要说“等你确认再推”；除非用户明确要求暂停，否则完成后直接推送。

## 非交互命令

避免会卡住的交互式文件操作：

```bash
cp -f source dest
mv -f source dest
rm -f file
rm -rf directory
cp -rf source dest
```

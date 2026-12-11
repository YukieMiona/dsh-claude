# 时间线进度与 DSH 工具卡片的实验（2026-12-10）

两项都由 `~/.dsh/plugins/dsh-claude/experiments.json` 控制（`src/experiments.ts`）。实验后的默认值是 `timelineProgress: "metadata"` 和 `dshToolCards: true`。写入 `"status"` 或 `false` 可以退回实验前的行为。

## 1. 任务树进度

问题：同步只传标题和状态，所以任务进度从 0 直接跳到 100%（`src/timeline-sync.ts`）。

方法：每种模式开一个新的 dsh-claude 会话。提示词相同，模型为 Claude Haiku。任务一共三个：

- 写 alpha 文件，3 步；
- 写 beta 文件，2 步，依赖 alpha；
- 数行数，1 步。

每种模式跑 1 次。数据从会话日志的 `plugin:timeline/tree` 快照读出。脚本和原始数据在 `/root/Desktop/Project/active/workspace/dsh-claude/notes/timeline-exp/`。

| 模式 | 工具调用 | 输出 token | 出现中间进度的任务 | 有结果说明的任务 | 说明与"阻塞"状态 |
|---|---|---|---|---|---|
| `status`（实验前） | 17 | 1934 | 0 / 3 | 0 / 3 | 无 |
| `fields` | 18 | 2238 | 0 / 3 | 0 / 3 | 有 |
| `metadata` | 18 | 2123 | 1 / 3（alpha 2/3） | 3 / 3 | 有 |
| `tool` | 19 | 2885 | 0 / 3 | 0 / 3 | 有 |

观察：
- `metadata`：Claude 在它本来就要调用的 TaskUpdate 里写进度，只多了 1 次调用。三个任务完成时都写了结果。中途进度只报了一次，可能的步数是三次。
- `tool`：Claude 到最后才调用一次 `timeline_tasks`，一次写入全部完成数。所以没有中间进度，token 也最多。
- token 差在 1934–2238 之间。每种模式只跑了 1 次，这个差在波动范围内，可以视为没有可测量的差别。`tool` 多出约 650–950，这一点比较明显。

推荐：`metadata`。

## 2. `mcp__dsh__*` 显示为 DSH 原生卡片

方法：同一提示词跑两个会话，开关分别为关和开。提示词依次调用 `list_subagent_models`、`list_agents`、`subagent`（DeepSeek Flash，回复 OK）和 `wait_agent`。

| 项 | 关 | 开 |
|---|---|---|
| 日志里的工具名 | `mcp__dsh__list_subagent_models` 等 | `list_subagent_models` 等 |
| 过程摘要 | 已调用工具 | 已调用工具并协调子智能体 |
| 行的显示 | 工具调用 · mcp__dsh__list_agents · {} | 查看子智能体 · 1个智能体 |
| 子智能体面板 | 1 个 | 1 个（没有多出一个） |

截图：`/root/Desktop/Project/active/workspace/dsh-claude/notes/timeline-exp/cards/cards-false-list.png`（关）和 `cards-true-list.png`（开）。

推荐：打开。

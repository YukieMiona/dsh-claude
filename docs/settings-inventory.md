# dsh-claude 设置页现状清单（2026-12-10）

第 1–6 节是 2026-12-10 改版前的基线，之后的改动见第 7 节。

来源：`src/global-settings.ts`（11 个描述符）、`src/client/ClaudeCodeSettings.tsx`（764 行）、`src/client/push-devices.tsx`、`src/client/locales.ts`、`src/index.ts`（插件配置）、本机 `~/.dsh/plugins/dsh-claude/settings.json`、`/root/.dsh/profiles/web/cordis.patch.yml`。默认值和本机值由 `readGlobalSettings()` 实际读出（空目录 = 默认）。

## 1. 页面结构（从上到下）

| # | 区块 | 内容 | 类型 |
|---|---|---|---|
| 1 | 标题 | 标题 + 一段说明 | 文字 |
| 2 | 诊断 | 可执行文件、版本、登录、握手、进程数、上限；"体检"按钮 | 只读 + 操作 |
| 3 | 套餐用量 | 用量条 | 只读 |
| 4 | 全局设置 | 下表 11 项（按条件隐藏 `prose`、`permissionMode`） | 设置 |
| 5 | Jira | 站点、邮箱、API token；连接 / 断开 | 凭据 |
| 6 | 通知 | 桌面通知开关（Web Push 设备、推送延迟和测试按钮已关闭，见第 4 节） | 设置（按设备） |
| 7 | 插件更新 | 版本、来源、状态；检查 / 更新 | 操作 |
| 8 | 安全 | 说明文字 | 文字 |

## 2. 全局设置（11 项）

| 键 | 文案（中 / 英） | 控件 | 可选值 | 默认 | 本机 | 存储 | 生效 | 引入 | 读取方（不含定义和文案） |
|---|---|---|---|---|---|---|---|---|---|
| `outputStyle` | 输出风格 / Output Style | select | 5 个内置（Default, Proactive, Concise, Explanatory, Learning）+ `~/.claude/output-styles/*.md` 里的用户风格；当前值不在列表里时追加在后面（`global-settings.ts:182-184`、`:443-445`） | `Default` | `Default` | `~/.claude/settings.json` | 新会话 | 33befcb 2026-08-21 Add global settings registry and output style management to Claude plugi | 1：client/ClaudeCodeSettings.tsx |
| `permissionSelector` | 权限选择器 / Permission selector | select | plugin, native | `plugin` | `plugin` | `~/.dsh/plugins/dsh-claude/settings.json` | 立即 | d5d56c9 2026-09-15 Add a permission-selector setting to switch between plugin and Host modes | 6：projection-routes.ts, client/ClaudeCodeSettings.tsx, client/ClaudePermissionSelect.tsx, client/projection.ts … |
| `permissionMode` | 默认权限模式 / Default permission mode | select | plan, default, acceptEdits, dontAsk, auto, bypassPermissions | `auto` | `bypassPermissions` | `~/.dsh/plugins/dsh-claude/settings.json` | 新会话 | 6947276 2026-09-15 Add Claude Code's own permission-mode selector to the composer | 9：projection-routes.ts, client/ClaudeCodeSettings.tsx, client/ClaudePermissionSelect.tsx, client/sidebar-tabs.tsx … |
| `renderer` | AI 输出渲染器 / AI output renderer | select | plugin, native | `plugin` | `native` | `~/.dsh/plugins/dsh-claude/settings.json` | 下一回合 | aeb9f09 2026-08-31 Let the user pick the AI output renderer (#14) | 22：adapter.ts, steering.ts, projection-routes.ts, http.ts … |
| `prose` | Markdown 彩色高亮 / Markdown colour highlighting | select | `plain`, `enhanced` | `plain` | `enhanced` | `~/.dsh/plugins/dsh-claude/settings.json` | 立即 | 95c55f0 2026-08-31 Add turn usage footer and optional Markdown colour highlighting | 28：pr-feedback.ts, adapter.ts, presenters.ts, steering.ts … |
| `linkedRepositories` | Git 状态栏 / Git status bar | select | auto, hidden, expanded, off | `off` | `off` | `~/.dsh/plugins/dsh-claude/settings.json` | 立即 | 7bfca1e 2026-11-15 feat(client): add a display mode for linked repositories | 4：client/ClaudeCodeSettings.tsx, client/styles.ts, client/index.tsx, client/linked-repositories-mode.ts |
| `turnDuration` | 每轮用时 / Turn duration | select | shown, hidden | `hidden` | `hidden` | `~/.dsh/plugins/dsh-claude/settings.json` | 立即 | 91831bf 2026-12-07 feat(settings): switches for the turn duration line and the scrolled-up progress line | 2：client/display-switches.ts, client/ClaudeCodeSettings.tsx |
| `workingDock` | 上滑时的进度行 / Progress line when scrolled up | select | shown, hidden | `hidden` | `hidden` | `~/.dsh/plugins/dsh-claude/settings.json` | 立即 | 91831bf 2026-12-07 feat(settings): switches for the turn duration line and the scrolled-up progress line | 4：client/display-switches.ts, client/ClaudeCodeSettings.tsx, client/styles.ts, client/ClaudeWorkingDock.tsx |
| `worktreeBranchPrefix` | Worktree 分支前缀 / Worktree branch prefix | text | 文本 | `claude` | `claude` | `~/.dsh/plugins/dsh-claude/settings.json` | 下一个 worktree | ae6a6ac 2026-08-22 Upgrade DeepSeek Harness dependencies to 0.1.1-rc.8 and add new worktree mode. | 1：client/ClaudeCodeSettings.tsx |
| `maxProcesses` | Claude 进程上限 / Claude process limit | text | 文本 | `4` | `5` | `~/.dsh/plugins/dsh-claude/settings.json` | 立即 | 993bdae 2026-08-26 Let users set the Claude process limit and idle timeout in Settings | 4：client/ClaudeCodeSettings.tsx, index.ts, doctor-routes.ts, supervisor.ts |
| `idleTimeoutMinutes` | 闲置回收时长（分钟） / Idle timeout (minutes) | text | 文本 | `30` | `60` | `~/.dsh/plugins/dsh-claude/settings.json` | 新会话 | 993bdae 2026-08-26 Let users set the Claude process limit and idle timeout in Settings | 1：client/ClaudeCodeSettings.tsx |

## 3. 设置页以外的设置

| 项 | 位置 | 默认 | 本机 | 说明 |
|---|---|---|---|---|
| 桌面通知 | 浏览器 localStorage（按设备） | 关（2026-12-10 起） | 各设备不同 | `session-notices.ts` |
| Web Push 设备 | 服务端 `push/devices.json` | — | — | 已关闭：`WEB_PUSH_ENABLED = false`（`notices/contract.ts:10`） |
| Web Push 延迟 `delayMs` | 服务端 `push/devices.json` | 60 秒（可选 0 / 30 / 60 / 300 秒） | — | 已关闭，同上（`contract.ts:56-57`、`push-devices.tsx:261-268`） |
| Teammate 标签记录 `dsh-claude:teammate-tabs` | 浏览器 localStorage（按设备） | — | — | 界面状态，不是设置（`sidebar-tabs.tsx:168`） |
| Jira 凭据 | 服务端 | — | — | 设置页第 5 区块 |
| 插件配置 `executablePath` `model` `idleTimeoutMs` `maxProcesses` `foregroundBashBackgroundMs` `gatewayUrl` `gatewayKeyFile` `keeper` `dshTools` | `cordis.patch.yml`（`llm-claude`） | 见 `src/index.ts` 的 `Config` | 本机设了 `gatewayUrl` `gatewayKeyFile` `keeper` | 设置页上看不到。网关只在两项都非空、且 URL 是本机回环地址时生效（`magpie.ts:41-44`） |

## 4. 标记

**死设置或在某些组合下失效**
- `prose`（读代码得出，页面上未验证）：`renderer` 为 `native` 时，这一行被 `visibleGlobalSettings()` 隐藏（`ClaudeCodeSettings.tsx:288`）。存下的值仍然起作用：启动时 `applyClaudeMarkdownTheme()` 照常应用（`client/index.tsx:179`），`hostProseCss()` 给 DSH 自己画的正文上色（`markdown-theme.ts:257-262`）。条件是插件已经在本页画过一段 Markdown，这样才知道 DSH 正文的类名。画 Markdown 的有计划面板、Teammate 面板、选中追问和活动卡片。本机是 `native` + `enhanced`：设置在这个条件下生效，但界面上看不到、改不了。
- `permissionMode`：`permissionSelector` 为 `native` 时被隐藏（由 Host 的沙箱决定）。
- Web Push（设备、推送延迟、测试按钮）：`WEB_PUSH_ENABLED = false`。服务端路由不挂载（`index.ts:347`），设置页不显示（`push-devices.tsx:172`）。代码还在。
- 插件配置 `keeper`：Windows 或 Electron 上不起作用（`index.ts:318`、`keeper-spawn.ts:56-57`）。本机是 Linux，起作用。

**重复的设置**
- `maxProcesses`、闲置超时：插件配置里有一份（`maxProcesses`、`idleTimeoutMs`，单位毫秒）。设置页里还有一份（`maxProcesses`、`idleTimeoutMinutes`，单位分钟）。设置页的值覆盖插件配置（`SupervisorLimits` 的注释）。两处的单位也不一样。
- 桌面通知：两个插件都有这一项，功能重叠。dsh-claude 叫"桌面通知"，dsh-claude-style 叫 `systemNotifications`。本机 `systemNotifications` 为 `true`。dsh-claude-style 还有 `soundCues`。

**名称和键不一致**
- `linkedRepositories` 在界面上叫"Git 状态栏 / Git status bar"。

**只在某一端生效**
- 桌面通知按设备保存（localStorage）。全局设置、Jira 凭据和插件配置保存在服务端，所有设备共用。
- 另有 `dsh-claude:teammate-tabs` 按设备保存，它是界面状态。

**复核**：2026-12-10，Muse 子智能体独立复核了第 1–4 节。它提出 7 条，逐条对照代码后全部成立，已改入上文。

## 5. 界面清单（基线）

测量方法：PC 上的 headless Chrome。game-check 为 BUSY（有游戏在运行）。开浏览器后 CPU 为 20–23%，低于 65% 的上限。

脚本 `measure.mjs` 模拟视口和 `prefers-color-scheme`。它从左下角用户菜单打开设置，点导航项。然后它在内容滚动容器（`[class*=_options]`）里计数。每个组合跑 1 次；页面是静态的，两种主题的数字相同。脚本和截图在 `/root/Desktop/Project/active/workspace/dsh-claude/notes/settings-redo/`（`tools/`、`baseline/`），原始数据在 `baseline/measurements.jsonl`。

字段：
- 分组：可见的 `h3` 标题数。
- 控件：可见的 `select`、`input`、`textarea`、`button`、`role=switch|combobox|radio`。
- 首屏控件：顶边在滚动容器可见区内的控件数。
- 屏数：`scrollHeight / clientHeight`（桌面 clientHeight 746，手机 682）。

| 页面 | 尺寸 | 分组 | 控件 | 首屏控件 | 屏数 | 第一个可改设置的位置 |
|---|---|---|---|---|---|---|
| Claude Code | 桌面 1500×1000 | 7 | 19 | 2（两个按钮：运行诊断、刷新额度） | 3.8 | "Claude Code 设置" 在第 1.31 屏 |
| Claude Code | 手机 390×844 | 7 | 19 | 2 | 4.4 | 第 1.61 屏；Jira 2.99，通知 3.63，权限边界 4.18 |
| 通用设置（DSH） | 桌面 | 5 | 18 | 12 | 1.9 | 第 0.07 屏 |
| 通用设置（DSH） | 手机 | 5 | 18 | 8 | 2.5 | 第 0.08 屏 |
| Claude Style | 桌面 | 6 个标签页（只量"通用"） | 24 | 18 | 1.3 | 第 0 屏 |
| Claude Style | 手机 | 同上 | 24 | 14 | 1.8 | 第 0 屏 |

观察（来自截图）：
- Claude Code 页的第一屏全是只读信息（运行状态、账号额度）。11 个全局设置排在 1.3 屏（桌面）到 1.6 屏（手机）之后。
- 手机上导航变成横向标签条。"Claude Code" 在第 4 个，只露出齿轮图标的一半（`baseline/cc-mobile-light.png`）。要先横向滑动才能点到。
- 标题左边的 "C" 图标在截图里只渲染了一部分。

写死的颜色和字号（`src/client/styles.ts` 中设置页用到的 32 个样式导出，加上 `ClaudeCodeSettings.tsx` 和 `push-devices.tsx`）：

| 项 | 数量 | 说明 |
|---|---|---|
| `var(--dsw-alias-*)` | 37 | 语义令牌 |
| `var(--dsw-static-*)` | 8 | 原始值令牌 |
| 十六进制颜色 | 4 | 3 个是 `var()` 的后备值（`#d69e2e` ×2 + `ClaudeCodeSettings.tsx:421` 1 个），1 个是 `settingsLink` 的 `#000` |
| `rgb()` | 0 | |
| 字面字号 | 14 | 9–20px 共 8 种。DSH 自己的设置页也写字面字号（`settings-general` 和 `primitives` 中 12/13/14px 最多），所以字面字号本身不算偏离 DSH |

DSH 的对照：
- 通用设置页用 `--dsw-alias-settings-card-stroke`、`--dsw-alias-settings-card-fill` 画卡片，组标题 13px/500，卡片内行之间用 `--dsw-alias-border-l2` 分隔。
- 控件来自 `@deepseek-ai/dsh-client-ui-primitives`：`Menu`、`Switch`、`Button`。dsh-claude 设置页的下拉框是自写的 listbox（`ClaudeCodeSettings.tsx:195-251`）。
- 通用设置页为插件开放了插槽：`settings.general.group.display.item`、`.interaction.item`、`.notifications.item`、`.data.item`、`.updates.item`（`dsh-client-ui-settings-general/src/client/GeneralGroup.tsx`）。显示类开关可以放进 DSH 自己的分组。

## 6. 原型实验（2026-12-10）

开关：每台设备的 `localStorage['dsh-claude:settings-ui']`，可选 `classic`（默认，旧版）、`dsh`、`function`、`frequency`。`dsh-claude:settings-preview` = `on` 打开实时预览。页面最后一项"设置页版式（试验）"可以切换，也可以切回旧版。代码在 `src/client/settings-layout.ts`、`src/client/SettingsDsh.tsx`。

| 版式 | 顺序 | 控件 |
|---|---|---|
| `classic` | 原顺序：状态、额度、设置、Jira、通知、更新、安全 | 自写下拉框，说明在"?"悬浮提示里 |
| `dsh` | 原顺序 | DSH `Menu`、`Switch`、`Input`；设置卡片令牌；说明在 ⓘ 提示里 |
| `function` | 设置在前，分为会话、显示、进程；状态类卡片在后 | 同 `dsh` |
| `frequency` | "常用"5 项展开，"高级"5 项折叠；状态类卡片在后 | 同 `dsh` |

测量方法：PC 上的 headless Chrome，只打开 DSH 页面（`127.0.0.1`）。脚本 `measure-layout.mjs` 先写入开关，再打开设置页。位置单位是"屏"，即元素顶边到内容顶部的距离除以可见高度。每个组合测 1 次。原始数据在 `/root/Desktop/Project/active/workspace/dsh-claude/notes/settings-redo/prototypes/measurements.jsonl`，截图在同一目录。本机显示 10 项设置（`prose` 被隐藏）。

| 版式 | 尺寸 | 第一屏内的设置 | 第一项 | 最后一项 | 额外点击 | 整页屏数 | DOM 节点 |
|---|---|---|---|---|---|---|---|
| classic | 桌面 | 0 / 10 | 1.40 | 2.39 | 0 | 4.0 | 209 |
| classic | 手机 | 0 / 10 | 1.75 | 2.83 | 0 | 4.6 | 209 |
| dsh | 桌面 | 0 / 10 | 1.32 | 2.11 | 0 | 3.7 | 216 |
| dsh | 手机 | 0 / 10 | 1.62 | 2.62 | 0 | 4.4 | 216 |
| function | 桌面 | 9 / 10 | 0.17 | 1.07 | 0 | 3.8 | 227 |
| function | 手机 | 6 / 10 | 0.22 | 1.34 | 0 | 4.6 | 227 |
| frequency | 桌面 | 5 / 10 | 0.17 | 0.50（高级标题 0.61） | 高级 5 项 +1 | 3.3 | 182 |
| frequency | 手机 | 5 / 10 | 0.22 | 0.58（高级标题 0.70） | 高级 5 项 +1 | 3.9 | 182 |

实时预览（`function` 和 `frequency`，桌面和手机相同）：高 51px，8 个 DOM 节点。本机两个显示开关都是关，所以预览只显示 Markdown 那一行。

渲染时间：从点导航到出现 3 个以上分组，单次测量在 493–895 ms 之间。各版式之间的差小于这个波动，所以没有可测量的差别。

手机上所有版式都一样：要先横向滑动标签条，才能点到"Claude Code"。

### 按数据的推荐

- **a 分组方式：按功能分组（`function`）。** 10 项设置都只要 1 次点击。桌面上最后一项在 1.07 屏，手机上在 1.34 屏。`frequency` 的整页短 0.5–0.7 屏，但"高级"的 5 项多 1 次点击。而且"常用"的划分没有使用数据支持，只是推测。
- **b 渲染方式：DSH 控件和语义令牌（`dsh`）。** 只换控件、不改顺序时，10 项设置占的高度变小。桌面从 0.99 屏降到 0.79 屏，手机从 1.08 屏降到 1.00 屏。DOM 节点多 7 个（+3%）。颜色全部来自 `--dsw-alias-*`，没有十六进制颜色。
- **c 实时预览：默认不开。** 成本小（51px、8 个节点，渲染时间没有可测量的差别）。可是这个实验测不出它带来的好处：三个显示开关都是立即生效，在聊天区就能看到结果。

### 实验中发现的问题

- 分组版式里，Jira 和通知两张卡片还是旧样式（衬线标题、标签在左）。正式改版时要一起换成 DSH 行。
- DSH 行里的说明文字很长。"默认权限模式"的说明有 6 行，直接显示会让行变得很高，所以原型把说明放进 ⓘ 提示。
- `prose` 在原生渲染器下被隐藏，但仍然生效（第 4 节）。所有版式都受影响。

## 7. 按 dsh-plugin-ui 规范改版（2026-12-10）

规范：技能 `dsh-plugin-ui`（`~/.dsh/skills/dsh-plugin-ui/`），每条规则有一份 ADR（U1–U7）。检查脚本 `scripts/ui_lint.py` 读取设置清单和样式文件。

**删除的功能（已确认的决定）**
- Web Push：服务端推送、设备列表、推送延迟、测试按钮，连同 `src/notices/` 和 `push-devices.tsx`。
- dsh-claude 的桌面通知：它和 dsh-claude-style 的 `systemNotifications` 重复。两者在同样的事件上通知：会话需要输入，或任务结束。标签页标题前的"●"标记保留（`watchTabMark`）。
- 设置页原型 `dsh`、`function`、`frequency` 和实时预览。

**新版式 `clean`**
- 由 `src/client/settings-manifest.ts` 声明生成：每项设置一行，写明控件、分组、父项和文案键。`scripts/settings-manifest.mts` 把它导出成 lint 用的清单。
- 不用卡片，只用分组标签和细线分隔的行（U2）。两到四个选项用分段控件，开关类用开关，其余用菜单（U3）。
- 依赖：`permissionMode` 挂在 `permissionSelector` 下面。权限选择器是 DSH 原生时，这一行保留，变灰，并附一句原因（U4）。`prose` 在原生渲染器下也照样显示。
- 说明文字按 D98 重写，只写影响范围（U5）。

**lint 结果**（`/root/Desktop/Project/active/workspace/dsh-claude/notes/settings-redo/lint/`）
- 旧版清单：18 条。说明超长 13 条，说明重复标题 2 条，两项选择用菜单 3 条。
- 新版清单：0 条。
- 设置页文件里的颜色字面量：1 条（`#d69e2e`，已删除）。
- 令牌名检查发现 `--dsw-alias-state-warning-primary` 在 DSH 中不存在，共 8 处，一直显示后备颜色。已改为 `--dsw-alias-state-warn-primary`。`styles.ts` 里另有 8 个未定义的令牌名，共 20 处，属于聊天区，留待之后处理。

**测量**：PC 上的 headless Chrome，只打开 DSH 页面。每个组合测 1 次。数据和截图在 `notes/settings-redo/clean/`。

| 版式 | 尺寸 | 第一屏内的设置 | 第一项 | 最后一项 | 整页屏数 |
|---|---|---|---|---|---|
| classic | 桌面 | 0 / 10 | 1.40 | 2.39 | 4.0 |
| classic | 手机 | 0 / 10 | 1.77 | 2.86 | 4.7 |
| clean | 桌面 | 9 / 11 | 0.10 | 1.23 | 3.2 |
| clean | 手机 | 7 / 11 | 0.11 | 1.61 | 4.1 |

单一变量的对照（clean 为基准，只改一项）：

| 变量 | 桌面最后一项 | 手机最后一项 | 手机第一屏设置 | 手机平均行高 | 其他 |
|---|---|---|---|---|---|
| 基准 | 1.23 | 1.61 | 7 | 91px | |
| 卡片 | 1.25 | 1.74 | 6 | 100px | 手机整页 4.6 屏 |
| 全部用菜单 | 1.23 | 1.39 | 8 | 79px | 改一项要 2 次点击，分段控件是 1 次 |
| 说明放进 ⓘ | 1.05 | 1.29 | 8 | 71px | 每读一条说明要 1 次点击或悬停 |

渲染时间 471–954 ms。单次测量的波动大于版式之间的差，所以没有可测量的差别。两种尺寸都没有横向溢出。

**按数据的推荐**
- 不用卡片：卡片在桌面上几乎不变，在手机上更长（+0.13 屏），第一屏少一项。
- 保留分段控件：它在手机上多占 0.22 屏，因为控件会换到文字下面。但改一项少 1 次点击，当前值和所有选项也一眼可见。
- 说明直接显示：放进 ⓘ 能省 0.18–0.32 屏，但每条说明多 1 次操作。按 D98 重写后，每条说明只有一行。

**之后的调整**
- 新版成为默认（owner 确认）。旧版 `classic` 仍可从页面最后的"试验 → 设置页版式"切回，下一轮删除。
- 账号与额度放在最上面。顶部是登录状态和 Claude 自己的额度：5 小时、每周、Fable。网关的其他额度（如 OpenCode）放在下面的"其他额度"。参照 codex-subscription：它的第一个设置页是账号与额度。
- 测量（每个组合 1 次）：桌面第一屏有 6 项设置。第一项在 0.41 屏，最后一项在 1.54 屏。手机第一屏有 4 项。第一项在 0.60 屏，最后一项在 2.09 屏。
- 9 个额度窗口全放在顶部时，手机第一屏一项设置都没有。所以网关的额度拆到了下面。

## 8. 分标签页，不再隐藏设置（2026-12-11）

owner 的要求：
- 设置分到多个标签页。
- 没有隐藏设置，每项都能在页面上改。
- 界面自解释，没有必要不写说明文字。

改动：

- 5 个标签页：概览、会话、显示、集成、高级。
- 概览：账号额度、运行状态、其他额度、插件更新。集成：Jira、Claude 可用的 DSH 工具、模型网关。高级：进程、Claude Code。
- 旧版 `classic`、版式开关 `settings-layout.ts` 和它们的测试已删除。所有设置行的说明已删除。
- 只保留 3 种提示：上级设置停用某项时的提示、重新加载插件的提示、安全说明。
- 插件配置 `llm-claude` 的 7 个字段现在都在页面上。`dshTools` 每个工具一个开关；`foregroundBashBackgroundMs` 按分钟显示。页面通过 DSH 的 `configForms` 写入 `cordis.patch.yml`。清空一个输入框，就恢复默认值。
- DSH 的设置服务只开放 `.volatile()` 字段（`dsh-settings` README）。所以 `src/plugin-config.ts` 把 7 个字段都标为 volatile。`model`、`foregroundBashBackgroundMs`、`dshTools` 在下一个会话生效，不重新加载插件。
- `executablePath`、`keeper`、`gatewayUrl`、`gatewayKeyFile` 只在启动时读取。修改后插件自己重启（`loader/volatile-update` → `ctx.fiber.restart()`）。
- 插件配置里重复的 `maxProcesses`、`idleTimeoutMs` 已删除（第 4 节的问题）。现在只有全局设置里的一份。
- 新增两项全局设置：`timelineProgress`（时间线进度写法）、`dshToolCards`（DSH 工具显示为原生卡片）。

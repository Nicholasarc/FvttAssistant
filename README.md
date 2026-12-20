# FVTT Assistant Skills

一套面向 Foundry VTT（dnd5e）的 agent 技能集合：新用户接入、连接、代操战斗、副 DM 账本与工具、遭遇设计、角色卡维护/翻译、数据模型与本地化排障，以及面向**玩家**的 **PL 模式**（改自己的卡、监听自己的回合、战术推荐、确认后一键执行）。
全部基于 **Foundry 13.x + dnd5e 5.x + midi-qol 13.x** 实测整理（基线：Foundry 13.351 / dnd5e 5.3.3 / midi-qol 13.0.63，2026-12-20）；PL 模式在 v0.4.4 完成真实非 GM 玩家账号全链路实测与防越权/防超游加固（详见 [PL-MODE.md](PL-MODE.md)）。

> **每次会话启动先问身份**：agent 会先问「这次您是 DM（默认）还是 PL（玩家）？」，未回答按 DM。用户可直接运行 `fvtt mode`（交互菜单）或 `fvtt mode dm` / `fvtt mode pl`；每次启动重新问。
> **全量原生 CLI（v1.0.0）**：`fvtt`（`mode` / `onboard` / `launch` / `check` / `actor` / `translate` / `dm` / `pl`）、`fvtt-dm`（21 个 DM/副 DM/备团/Plutonium/战斗子命令，含 `next-turn`）、`fvtt-pl`（PL 防超游子命令）。**100% 原生 CDP 直连、零第三方 npm 依赖、彻底脱离 `arcanedesk-cli`**，不再在 `skills/` 内保留旧 `.ps1` 脚本。
> **设计哲学先看 [PHILOSOPHY.md](PHILOSOPHY.md)**：注意力解放，而非游戏导师——降低 FVTT 操作与系统理解负担，不做竞技化评分与重型复盘。
> **维护 / 二次开发先看 [MAINTAINING.md](MAINTAINING.md)**：源 = 仓库 `skills\` 与 `cli\`；`build.ps1` 校验/打包；`install.ps1 -LinkCli` 支持开发者直连源码免复制。
>
> **新用户先看 [ONBOARDING.md](ONBOARDING.md)**：直接运行 `fvtt onboard`（或包根 `pwsh -File onboard.ps1`）完成引导与原生 CDP 体检（`fvtt check`）。
> **你是玩家？** 看 **[PL-MODE.md](PL-MODE.md)**：强制非 GM、严格防超游读遮罩与叙事写白名单、不暴露 `debug-eval`。
> **零外部 CLI 依赖**：自 v1.0.0 起，连接/体检/场景/Token/角色 CRUD/建卡/传图/Plutonium/Effect/汉化与全部 DM/PL 原生战斗引擎均由 `cli/` 直连 Chrome CDP 原生实现，仅需 Node.js 24.x + Chrome（不再依赖 `arcanedesk-cli` 或上游 `arcane-*` Skill）。详见 **[DEPENDENCIES.md](DEPENDENCIES.md)**。

> 本包**不包含**任何特定世界的地址、账号、token id、截图或对局记录。连接参数由使用者自己的 `.fvtt-assistant.json` 提供。

## 包含的技能（4 个精简核心 Skill + 按需 `references/`）

| skill | 用途 |
|---|---|
| `fvtt-onboarding` | **统一入口与接入**：会话首问身份（DM/PL）、`fvtt mode / onboard / launch / check`、独立 Chrome 与配置红线、路由分发（附 `references/arcanedesk-local.md`） |
| `fvtt-dm` | **DM / 副 DM 模式**：`fvtt-dm` 全流程（备团布场、Plutonium 导怪、遭遇预算、战斗代操、动作经济账本、移动测距、模板 AoE、ActiveEffect 与规则速查；附 `references/` 深度参考） |
| `fvtt-pl` | **PL（玩家）模式**：`fvtt-pl` 严格防超游与非 GM 隔离的战况读取、`Hooks.on` 事件监听提醒、行动偏好、战术推荐与玩家确认后一键执行（`advance=false`） |
| `fvtt-actor` | **公用角色卡域（DM & PL 通用）**：`fvtt actor`（按 `mode` 自动执行 DM/PL 权限门禁：查改角色与内嵌 Item、离线裁切 512×512 圆环头像、GM 专属原生 CDP 建卡与传图）+ `fvtt translate`（离线 `fvtt-Actor-*.json` 汉化与 0 违规校验；附 `dnd5e-data-model` / `actor-item-crud` / `midi-qol-activity-parameters` / `glossary.json`） |

## 环境要求

- Windows 10/11 + PowerShell 7（`pwsh`）；**Node.js 24.x**（原生 TS + 内置 `fetch`/`WebSocket`，零 `npm install`）；Chrome。
- **零外部 CLI 依赖**（v1.0.0 起彻底移除 `arcanedesk-cli`，详见 [DEPENDENCIES.md](DEPENDENCIES.md)）。
- 一个可登录的 Foundry VTT 世界（dnd5e 系统），以及一个给 agent 用的 **GM 账号**（推荐专用账号）。
- 战斗/副 DM 类技能假设装了 **midi-qol**（13.x），可选 DAE、times-up、ActiveAuras / auraeffects、dfreds-convenient-effects。
- 遭遇设计用到 **Plutonium** 模块；Plutonium 导入/遭遇设计里的中文名查询用到 dnd5e 2024 规则。
- 可选：**5E 不全书**搜索服务（`https://github.com/DND5eChm/5echmweb_search`，`npm install` + `npm start`，默认 `http://127.0.0.1:13000`）——供 `fvtt-rules-lookup.ps1` 与 `fvtt-actor-translate` 使用；没有也不影响其它技能。**安装、配置、验证步骤见 [DEPENDENCIES.md](DEPENDENCIES.md)**。
- 可选：Python + Pillow（`fvtt-encounter-design/scripts/grid_preview.py`）。

## 安装

### 一键引导（推荐，新用户）

```powershell
pwsh -File .\onboard.ps1
```

它会检查环境 → 把 `skills\fvtt-*` 装到 `<工作区>\.agents\skills\`（被改过的同名 skill 先备份到 `<工作区>\.fvtt-assistant\backup\skills-<时间戳>\`）→ 问网址并写 `.fvtt-assistant.json` → 起专用调试 Chrome → 等你自己登录 → 跑只读体检。
常用参数：`-TargetUrl <url>`、`-Workspace <目录>`、`-CdpPort 9333`、`-ChromePath <chrome.exe>`、`-NoWait`、`-NoLaunch`、`-SkipInstall`、`-Force`。详见 [ONBOARDING.md](ONBOARDING.md)。

### 手动安装

1. 把 `skills\` 下的 `fvtt-*` 目录复制到你的 agent 的 skills 目录：
   - DSH / 本机约定：`<你的工作区>\.agents\skills\`（或用户级 `%USERPROFILE%\.agents\skills\`）。
   - 也可以用自带脚本：`pwsh -File install.ps1 -SkillsDir D:\your-workspace\.agents\skills`
   - 其它 agent 平台按其 skill 目录约定放置（每个目录一个 `SKILL.md`）。
2. 在**你的项目根目录**放一份 `.fvtt-assistant.json`（从 `config.example.json` 复制后改）：
   ```json
   {
     "targetUrl": "http://<host>:<port>/game",
     "cdpPort": 9333,
     "profile": "foundry",
     "stateDir": ".fvtt-assistant/state",
     "ledgerDir": ".fvtt-assistant/battles"
   }
   ```
   环境变量也可覆盖：`FVTT_TARGET_URL`、`FVTT_CDP_PORT`、`FVTT_PROFILE`、`FVTT_ASSISTANT_CONFIG`。
   所有脚本通过 `fvtt-deputy-dm/scripts/deputy-common.ps1` 读同一份配置。没有配置会直接报错，不会猜地址。
3. 起**独立的**调试 Chrome（专用 profile + `--remote-debugging-port=<cdpPort>`），自己登录 Foundry。**不要复用/关闭日常浏览器**。可用 `pwsh -File <skills>\fvtt-onboarding\scripts\fvtt-launch-chrome.ps1 -ConfigPath <配置>`，或手动命令见 `fvtt-arcanedesk-local/SKILL.md`。
4. 验证（只读）：`pwsh -File <skills>\fvtt-onboarding\scripts\fvtt-check.ps1 -ConfigPath <配置>`；
   或手动：`arcanedesk-cli --port <cdpPort> --profile foundry --target-url <targetUrl> doctor` —— 注意 `doctor` 退出码 1 可能只是缺 midi-qol，要看返回的 `diagnostics` 分项。

## 技能之间怎么串

- 新用户：`fvtt-onboarding` → `fvtt-arcanedesk-local` →（备团）`fvtt-encounter-design` →（战斗）`fvtt-combat-dm` / `fvtt-combat-pc` + `fvtt-deputy-dm`（+ `fvtt-active-effects`）。
- 玩家：`PL-MODE.md` → `fvtt-pl-mode`（`fvtt-pl status` → `fvtt-pl actor` / `fvtt-pl watch` → `fvtt-pl recommend` → 玩家同意 → `fvtt-pl execute --confirm`；旧版 `fvtt-pl-*.ps1` 保留兼容）。`mode=pl` 时 GM/副 DM 脚本硬拒（`PL_MODE_BLOCKED`）。
- 修改 Actor/Item 前读 `fvtt-actor-item-crud` + `fvtt-dnd5e-data-model` + `fvtt-plutonium-import`（导入时）。
- 中文化诊断用 `fvtt-dnd5e-locale`；人物卡汉化用 `fvtt-actor-translate`。
- 连接参数只在 `.fvtt-assistant.json` 里改，脚本不再硬编码地址/端口/路径。
- 数据落盘：账本写在 Combat flag（`world.deputyLedger`）并镜像到 `ledgerDir\<battleId>\ledger.json`；状态/收据在 `stateDir`。

## 工作原则（重要）

- **优先走引擎**：midi-qol 工作流 / activity 接口（`use-action`、`execute-turn` 实际调 `MidiQOL.completeItemUse`）、DAE/ActiveEffect flags、aura、模板；不要绕过它们自己算。手动脚本只是引擎不支持/拿不到时的兜底。
- 规则查权威数据：activity/item 数据、compendium、5E 不全书（若部署），不要凭记忆造规则/译名。
- 写世界前向用户展示摘要并取得**当次**确认；`--yes` 参数不是确认。
- **PL（玩家）身份**：每次会话启动先问身份（DM 默认 / PL）；PL 模式强制 `mode=pl` 与非 GM 账号、不暴露 `debug-eval`、严格防超游读遮罩与写白名单、默认不自动执行、执行硬锁 `advance=false`、不确定禁止重放。外部依赖 `arcanedesk-cli` 与 5E 不全书继续保持独立安装，不随本包再分发。
- 不确定的写入（indeterminate / RUNTIME_INTERRUPTED）**禁止重放**，先回读对账。
- 角色/物品、场景、账本等一切以实际回读为准。

## 已知边界 / 未验证

- 版本敏感：字段/命令以基线版本为准；换版本先做只读探测（`fvtt-check.ps1` / `doctor`、`token-actions`、`turn-context`）。
- 引导脚本与 Chrome 启动按 Windows 编写和实测；其它平台未验证。
- 模板类 activity（`placed-template / wait-for-human`）：CLI `execute-turn/use-action` 直跑会停在 `WorkflowState_AwaitTemplate`；`fvtt-deputy-template.ps1` 已跑通模板自动结算路径（2026-12-19），`fvtt-deputy-aoe.ps1` 保留为手动兜底。
- `fvtt-deputy-dm` 的简化状态→攻击掷骰判定只是兜底；正路是 DAE/midi effect flags。AoE 手动脚本不计豁免优劣势。
- 移动脚本不做寻路/掩体/LOS；`-Force` 超速放行、`-Disengage` 实扣附赠未实测，首次先 `-DryRun`。
- 无真实巢穴动作怪物实测（仅 override 模拟账本逻辑）；专注自动断裂/受伤体质豁免靠 DM/回读。
- `fvtt-active-effects`、`fvtt-deputy-template.ps1` 为 2026-12-19 新增，已随 v0.2.0 进入本包。
- Plutonium/5E 不全书等第三方模块/数据源请按各自许可使用；本包不附带它们的代码/数据。
- **PL 模式（v0.4.4 已在真实非 GM 玩家账号完成全链路实测 + 离线回归全绿）**：严格由插件自身实施 `mode=pl` 隔离、强制非 GM、防超游读遮罩（过滤 `hidden=true` 与非 OBSERVER 敌方精确 HP/AC）与写白名单（仅允许叙事/外貌/物品描述文本）。一键执行仅覆盖 `execution=immediate` 动作；模板/AoE、移动、反应需玩家手动。详见 `PL-MODE.md`。

## 版本

v1.1.0 — 2026-12-20。PL 玩家战斗辅助增强（吸收朋友反馈思路重写：角色绑定、预烘焙能力画像、持续监听与战后复盘）：
- 新增 `fvtt-pl bind` / `assist` / `report`（`cli/src/pl/assist.ts` + `cli/src/pl/browser/assist.js`）：按 `(origin, world, user)` 隔离绑定主角/伙伴，自动提取 `<key>.profile.json` 预烘焙能力画像（资源与恢复周期、Action/Bonus/Reaction、专注项、指纹检测）并支持 `bind playbook` 策略备注；`assist` 提供常驻可折叠面板、`epoch/seq/ack` 事件队列、跳过 `defeated` 单位的 `on_deck` 提醒、桌面弹窗、20s `lease` 自动清理与断线重连；`report` 生成克制的本地复盘（损坏 JSONL 容错）。
- 新增离线单元测试 `tests/pl-mode-selftest/assist.test.ts`；同步更新 `PL-MODE.md`、`skills/fvtt-pl/SKILL.md`。
- `fvtt-pl watch` 支持 `--token` / `--actor` 多角色过滤；`brief.ts` 优先按玩家拥有/角色/可观测判定阵营，避免误将 `disposition=-1` 友方当敌方。

v1.0.2 — 2026-12-20。补齐 AI 副 DM 回合执行原则与规则核对清单（仅文档/Skill 变更，CLI 保持薄封装、不引入状态机）：
- [skills/fvtt-dm/SKILL.md](skills/fvtt-dm/SKILL.md)：新增「2. 回合执行与决策原则」（逐回合决策与「观察 → 权衡 → 执行 → 核对」循环、`fvtt-dm run` 批处理边界、单回合施法限制与规则速记、专注交由 Midi-QOL、执行后对账与真相源、开战前/轮外/备团边界）。
- 新增 [skills/fvtt-dm/references/combat-rules-checklist.md](skills/fvtt-dm/references/combat-rules-checklist.md)：收录单回合施法限制（2024/2014）、附赠动作来源与多段攻击记账、反应防重扣、专注与 ActiveEffect、借机与未接管环境项、`next-turn` 防误推、Linked/Unlinked 与 0 HP/收尾边界。
- 对齐 [skills/fvtt-dm/references/combat-pc.md](skills/fvtt-dm/references/combat-pc.md)：补充单回合施法限制并统一专注交由 Midi-QOL 自动处理。

v1.0.1 — 2026-12-20。朋友一键分发包 + 实战打磨与 Midi-QOL / DAE 自动化收束（离线 125 项全绿）：
- **朋友小范围测试 / AI Agent 一键分发包**：新增根目录 `package.json`、纯 Node 24 零依赖 JS 发射器 `cli/scripts/emit-dist.mjs`、`AGENT-SETUP.md` 与 `fvtt onboard --agent <auto|agents|claude|codex|cursor|antigravity>`（PL 模式默认端口 `9334`）；`build.ps1` 自动同步产出 `release\fvtt-assistant-<version>.tgz` 与朋友精简包 `fvtt-assistant-friend-v<version>.zip`。
- **PL / DM 反应与豁免弹窗分工（决策全留给 AI）**：`combat-lib.js` / `execute-action.js` 区分带倒计时的 Midi-QOL 反应/豁免窗与配置窗——PL 模式等待玩家自行点击或倒计时结束，不再 1.5s 误早退；DM 模式快速回传弹窗文本、单选/复选项与按钮，并新增仅 DM 可用的薄原语 `fvtt-dm dialog list|click` 供授权代操时由 AI 自主决策点击。
- **战斗回显、批处理与紧凑侦查修复**：
  - `execute-action.js` 透传 `d20/total/[ADV|DIS]/hit/crit`、豁免结果、`DamageRoll.isCritical` 且不再覆盖对侧优劣势，修复非豁免动作误报幽灵 `failedSaves`；
  - `fvtt-dm action` / `template` 默认打印单行当前行动者账本余量（完整表用 `--full-ledger`）、未命中不误显伤害、重击标记不一致时打印 `WARN CRIT_DAMAGE_FLAG_FALSE`；
  - `fvtt-dm run` 补齐 `--help` 中的 `plan.json` schema 示例、修复多连击吞输出 Bug、自动同步 0HP NPC `DEFEAT-SYNC`、`indeterminate` 统一返回退出码 `5`；
  - `fvtt-dm state --brief` 单 WS 返回按先攻排序的存活单位（带 `*`、`(col,row)`、`init`、ActiveEffects）、`itemUses`、经济余量与最近 3 条掷骰；新增内置 DAE 模板 `disadvantage-attack-1attack.json`，同步更新 `fvtt-dm` Skill 与 `references/combat-pc.md`。

v1.0.0 — 2026-12-20。原生战斗引擎全量替换，**彻底脱离 `arcanedesk-cli`**（零外部 CLI 依赖、零第三方 npm 依赖；离线 119 项全绿 + 真实 Foundry `13.351` / `dnd5e 5.3.3` / `Midi-QOL 13.0.63` / `Plutonium 2.18.3.v13` / `Babele 2.9.1` 实机验收通过）：
- **原生战斗引擎（`cli/src/core/native-combat.ts` + `cli/src/core/browser/*.js`）**：
  - 全量原生实现 `turn-context` / `battle-context` / `token-actions` / `next-turn`（`game.combat.nextTurn()`）与 `useDmAction` / `executeDmTurn` / `executePlTurn`，支持复用调用方单条 `CdpSession` WebSocket。
  - 基于真实 Foundry v13 实测适配：`Token#setTarget` + `UserTargets` 选目标（v13 已移除 `game.user.updateTokenTargets`）、dnd5e 5.3.3 武器基础伤害去重、Foundry v13 `<dialog>` / `*Dialog` / 中文 Babele 标题（`攻击检定` 等）1.9s 快速 `RESOLVE_DIALOG` 检测、投掷/多用武器 `input.attackMode` 支持、`PL ACTIONS` 空法术位 `[无可用环位]` / `slots=EMPTY` 标注与 PL 源头物理隔离。
- **彻底移除外部 `arcanedesk-cli` 依赖**：删除 `cli/src/core/arcanedesk.ts`、`tests/dm-cli-selftest/mock-arcanedesk.mjs`、`tests/pl-mode-selftest/fake-cli.js`；全部 4 套离线回归套件（`pl-cli` 53 + `dm-cli` 34 + `extended-cli` 16 + `native-combat` 17 = **120 passed, 0 failed**）100% 跑在原生 CDP 引擎上；新增独立推回合子命令 `fvtt-dm next-turn`。
- **真机实测验收**：在真实 Foundry `13.351` / `dnd5e 5.3.3` / `Midi-QOL 13.0.63` / `Plutonium 2.18.3.v13` 完成 `fvtt check`（0 WARN）、DM 战斗 `state` / `actions` / `action`（攻击、升环、模板与召唤拦截、空环位拒绝、`RESOLVE_DIALOG` 1.9s 快速挂起保护）、2 回合批处理 `fvtt-dm run`（2.24s 完成 2 移动 + 2 投掷攻击 + 2 `nextTurn`）+ 0HP NPC 自动跳过、`fvtt-dm template --dry-run`、`fvtt-dm plutonium candidates/statblock/import --dry-run`、`fvtt actor create --apply`（含 `requestId` 幂等防重）与 `fvtt actor set-token`（原生 `FilePicker.upload` 回读一致）。

v0.7.0 — 2026-12-20。全量 CLI 化收束 + 原生 CDP 扩张 + 14 Skill 瘦身为 4 个核心 Skill（正文降重 91%）：
- **剩余能力全量 CLI 化（全部原生 CDP / 纯离线，不新增任何 `arcanedesk-cli` 依赖）**：
  - 入口与连接：`fvtt onboard`、`fvtt launch`、`fvtt check`（原生 CDP 体检，替代 `tabs/doctor/world-info`）；包根 `onboard.ps1` / `check.ps1` 改薄转发。
  - 公用角色卡域（DM & PL 共用 + 统一 `mode` 策略门禁）：`fvtt actor <list|show|set|item|make-token|create|set-token|translate>`——PL 自动收紧至 `isOwner` + 叙事白名单并硬拒 GM 写操作；DM 支持原生 CDP `Actor.create` / `FilePicker.upload`（带 `requestId` 幂等防重）与完整内嵌 Item CRUD（自动备份与回读校验）。
  - 离线人物卡汉化：`fvtt translate <extract|apply|compare|lookup|passage|glossary>`（零外部依赖，共享 `cli/src/core/corpus.ts`，保留 `class/subclass/race/background` 红线硬锁）。
  - 备团与效果补齐：`fvtt-dm plutonium <candidates|statblock|import>`、`fvtt-dm scene grid-preview`、`fvtt-dm rules` 增强（`--content <index>` 与 `--local` 离线检索）、`fvtt-dm effect templates` 与 `--template <name>` 内置模板。
  - 战斗解耦准备：新增 `cli/src/core/combat-engine.ts` 抽象接口，把对外部 `arcanedesk-cli` 的调用收缩到单一战斗执行边界，为下一阶段原生战斗引擎铺路。
- **Skill 体系瘦身与清理**：原 14 个 `fvtt-*`（106,813 字符正文 + 53 个旧脚本）收束为 4 个精简核心 Skill（`fvtt-onboarding`、`fvtt-dm`、`fvtt-pl`、`fvtt-actor`，合计仅 9,556 字符、0 旧脚本），全部深度文档下沉至按需读取的 `references/`；`install.ps1` 新增 `-LinkCli`（开发态直指源码）与 `-CleanObsolete`。
- **离线回归**：`pl-cli.test.ts`（53 passed）+ `dm-cli.test.ts`（34 passed）+ 新增 `extended-cli.test.ts`（16 passed）+ `session.test.cjs` + 仓库语法与零遗留脚本守卫全绿。

v0.6.1 — 2026-12-20。DM 薄 CLI 补齐战前 / 备团与快速布场层（新增 5 个子命令，总计 19 个子命令）+ `fvtt-encounter-design` 快速布场两档规范重构（均在真实 Foundry `13.351` / `dnd5e 5.3.3` + 干净子代理全链路实测通过）：
- **战前 / 快速布场 5 个新子命令（零临时 `.js`、单 CDP WS 直连）**：
  - `fvtt-dm scene [show|list|capture] [--ascii]`：非战斗态读取场景尺寸、统一 0-based 可玩格网范围（兼容 `sceneRect` 偏移）、已有 Token、墙体数、紧凑 ASCII 格网图与 CDP 原生 `Page.captureScreenshot` 截屏。
  - `fvtt-dm actors [list|show]`：紧凑角色/怪物目录（46 个 Actor 仅 ~3.4KB，替代 600KB+ 原始 JSON 拉取），内置 2024 CR→XP 与自动异常标记（`hp_gt_max` / `huge_temp_hp` / `extreme_ability` / `zero_speed` / `test_name` / `hp_max_zero` / `no_items` / `no_activities`），支持 `--type` / `--folder` / `--min-cr` / `--max-cr` / `--search` / `--anomalies-only` 与精简战力卡 `show`。
  - `fvtt-dm token <list|spawn|update|remove|validate>`：防呆批量部署与校验——内部使用 `await actor.getTokenDocument(overrides)` 并强制写入 `actorId`（彻底杜绝 `prototypeToken.toObject()` 漏 `actorId` 的空壳 Token 返工），写入前自动校验越界与新旧重叠、提示跨墙，写入后自动回读验收并打印一键 `ROLLBACK` 命令。
  - `fvtt-dm encounter budget`：内置 2024 DMG 预算与 CR→XP 表（无多怪倍数），支持纯离线快算与直连读取队伍血量/怪物异常预警（`PARTY_WOUNDED` / `LOW_HP_PC` / `ACTION_ECONOMY`）。
  - `fvtt-dm journal <list|create|update|delete>`：默认仅 GM 可见（`ownership.default=0`），支持纯文本/简易 Markdown 自动转 HTML；`fvtt-dm state` 非战斗态附带 `scene`/`actors` 引导提示。
- **Skill 规范重构与防过度交付**：`fvtt-encounter-design/SKILL.md` 拆分为「快速布场（默认 4 步、严禁主动写 GM 日志/本地 `.md`/Pillow 标注图/临时 `.js`）」与「完整遭遇设计」，删除 `prototypeToken.toObject()` 坑示例并全局统一 0-based `(col, row)` 坐标；同步更新 `fvtt-deputy-dm` 与 `fvtt-combat-dm`。
- **离线回归 + 真机实测**：`dm-cli.test.ts` 新增 `D14a`–`D14e` 后 **34 passed**、`pl-cli.test.ts` **53 passed**、`session.test.cjs` **PASS**；真实 Foundry 46-Actor 场景以干净子代理按原话实测布场（8 条命令、0 个 `.js`、0 返工、~1 分 52 秒 / ~257K total tokens，较改造前 ~10 分钟 / 10–13M tokens 降耗约 98%）。

v0.6.0 — 2026-12-20。DM 侧统一薄 CLI（`fvtt-dm`）全面收敛 + 顶层模式选择命令（`fvtt mode`）+ PL 模式常态待机与施法红线增强（均在真实 Foundry `13.351` / `dnd5e 5.3.3` / `Midi-QOL 13.0.63` / `DAE 13.0.28` 上全链路实测通过）：
- **顶层身份与模式选择命令（`fvtt mode`）**：支持交互终端菜单选择进入 DM（默认）或 PL 模式，也支持 `fvtt mode dm|pl|show`、`--interactive`、`--config`、`--json`，非交互终端安全输出当前模式不挂起。
- **DM 侧统一 Node 24/TS 薄 CLI（`fvtt dm` / `fvtt-dm`，14 个子命令）**：零第三方运行时依赖、直连 CDP 单 WebSocket 复用、强制 `mode=gm` 与 GM 账号（`PL_MODE_BLOCKED` / `DM_REQUIRES_GM`），保留全部原有 `.ps1` 脚本兼容并新增免 PATH 兜底启动器 `skills/fvtt-combat-dm/scripts/fvtt-dm.mjs` 与全局 `fvtt-dm.cmd` 垫片：
  - 只读 / 会话 / 事件驱动监听：`state`（`--quick` 229ms，默认仅当前行动者到存活目标测距）、`actions`、`uses`、`session <audit|snapshot|options|start|watch|collect|stop|finish|report|reset>`（支持链接原卡 PC 与 NPC 混编开战、`--require-unlinked`、`events.jsonl` 幂等采集与 `summary.json` 战报）、`watch`（升级为单 WS `Hooks.on('updateCombat'/'deleteCombat'/'createCombat'/'createChatMessage'/'updateChatMessage')`，实测攻击落锤即刻唤醒 `WATCH_TRIGGER` 反应窗口，支持 `--standby`、倒序保护与断连重连）。
  - 核心写操作与账本：`ledger <show|init|spend|record|override|sync|journal|reconcile>`、`move`（路径测距/地形倍率/预算/`OA-CANDIDATE`/`--disengage`/`--force`）、`action`（轮外 `reaction`/`legendary`/`mythic`/`lair`、`placed-template` 拦截引导 `template`、`indeterminate` exit 5 禁重放、自动 `syncDefeated`）、`run`（单 WS 复用前置 `Guard` 弹窗/占位/步速/0HP 链接 PC `CHECK_DEATH_SAVE` 暂停、0HP NPC 自动 `SKIP`、`execute-turn` + `postJs` 捕获攻击卡 + 账本入账）。
  - AoE / 兜底 / 效果 / 规则：`template`（CDP 原生 `Page.bringToFront` + Midi-QOL `Fireball` 全链路实测 **2.02s**，较原 PS1 版 5.4s 提速 2.7 倍）、`aoe`（手动多目标豁免兜底）、`manual <damage|heal|temp|set-hp|consume|condition|deathsave|chat>`（修复 `--add`/`--remove` 同条件冲突）、`effect <list|show|create|delete>`（DAE `allValidSpecKeys` 校验）、`rules <keyword>`（直连本地 5E 不全书）。
- **PL 侧薄 CLI 增强**：新增 `fvtt-pl watch --standby` 常态待机与战斗自动启停、DM 倒序回退回合保护（`--last-round`/`--last-turn`/`rewound=true`）、t-1（`PL_ON_DECK`）状态与战术简报预取、`fvtt-pl prefs` 玩家行动偏好、防超游阵营分队与变化简报（`PL BRIEF`/`BRIEF_DELTA`）、30s 提醒卡与可配置快捷行动面板（默认关闭）、以及施法红线与经审计 `fvtt-pl cast-prompt`（仅弹原生确认框，不代放模板不代掷骰）。
- **离线回归与发布门禁**：新增 `tests/dm-cli-selftest/dm-cli.test.ts`（**29 passed**），连同 `pl-cli.test.ts`（**53 passed**）、`run-tests.ps1`（PL 保留版 + DM 语法/会话 mock）与 `session.test.cjs` 全部接入 `release.ps1`；`build.ps1` 同步把 `CHANGELOG.md` 打入分发包。

v0.5.0 — 2026-12-19。统一 Node/TS 薄 CLI 起步（PL 侧 `fvtt-pl` 率先收敛）+ 保留原技能脚本与独立外部依赖：
- **统一 Node 24/TS 薄 CLI（`cli/`，`fvtt` / `fvtt-pl`）**：零第三方运行时依赖（直用 Node 24 原生 TypeScript、`fetch`、`WebSocket`）；外部 `arcanedesk-cli` 与 5E 不全书继续作为独立依赖项，不随本包打包或再分发。
- **直连 CDP 消除冷启动**：`cli/src/core/cdp.ts` 直接发现 Foundry 页签并复用单条 WebSocket 会话（单次 `actor set --apply` 从 5 次外部 CLI 进程降为 1 条 WS 复用，大幅提速且零临时 `.js` 文件）；`watch` 在单条 WS 上分段执行 `Hooks.on('updateCombat'/'deleteCombat'/'createCombat')` 毫秒级唤醒（唤醒时复用同一连接直接输出实时状态与动作表，省掉一整轮 `status` 往返；页面重载自动重连不误报 `PL_ENDED`），命中 `my_turn`/`on_deck` 时 0ms 在 FVTT 视口右下角渲染暗色圆角提醒卡并播放风铃和弦（桌面 WPF 弹窗同步按 FVTT 窗口定位屏幕并统一 `Ring06.wav` 风铃声）。
- **更硬的安全边界**：PL CLI 彻底移除 `ARCANE_FVTT_DEBUG_EVAL` 且**绝不暴露 `debug-eval`**（显式抛 `PL_DEBUG_EVAL_FORBIDDEN`）；封闭枚举仅允许执行经审计的 4 个页面脚本；严格防超游读遮罩 + CLI/JS 双层写白名单；`arcanedesk.ts` 仅允许委托 `turn-context`/`battle-context`/`execute-turn` 三个 `--no-gm` 引擎命令（硬锁 `advance=false`），并对外部返回做二次脱敏防敌方精确数值泄漏。
- **保留兼容 + 精简 `SKILL.md`**：保留原有 `skills/fvtt-pl-mode/scripts/fvtt-pl-*.ps1` 与 `scripts/js/*.js` 技能脚本，新增免 PATH 兜底启动器 `fvtt-pl.mjs`；`skills/fvtt-pl-mode/SKILL.md` 精简 75%（187→46 行）并清理旧版文档矛盾；`build.ps1`/`install.ps1`/`release.ps1` 同步支持 `cli/` 打包、安装到 `<SkillsDir>\..\fvtt-cli\` 与 `%APPDATA%\npm\fvtt*.cmd` 全局垫片。
- **真机实测与离线回归**：已在真实 Foundry 13.351 / dnd5e 5.3.3 / Midi-QOL 13.0.63 非 GM 玩家账号上全链路跑通（状态/防超游遮罩 150–170ms、白名单拦截、禁 `debug-eval`、`Hooks.on` 唤醒与 3+ 人 `PL_ON_DECK` 0ms 视口右下角风铃提醒卡、推荐登记与确认后一键执行 `advance=false`）；新增 `tests/pl-mode-selftest/fake-cdp-server.mjs`（零依赖 HTTP+WebSocket 模拟服务器）与 `pl-cli.test.ts`（43 项全绿），与保留版 47 项 PS1 回归一起接入 `release.ps1` 发布门禁。

v0.4.4 — 2026-12-19。整合战斗增强改进（吸收并修缮本地候选版 0.4.0-local.1）与 PL 模式缺陷修复：
- **DM 战斗会话与性能**（`fvtt-combat-dm` / `fvtt-combat-pc` / `fvtt-deputy-dm`）：新增 `fvtt-session.ps1` + `session.js`（`Audit` 战前只读体检缺伤害/伤害类型/集群战术/旧遭遇/弹窗、`Snapshot`、`Options` 目标初筛、`Start` 遇旧遭遇暂停且默认兼容真实跑团链接原卡 PC / 可选 `-RequireUnlinked` 沙盒模式、`Watch`/`Collect`/`Stop` 页面事件观察器并修复链接角色 `updateActor` 漏采样、分页提升至 60 条且判空安全、`Finish` 校验快照删指定 Combat 保留棋子与聊天、`Report` 独立生成 `summary.json`、`Reset` 仅无遭遇时还原独立玩家棋子）；`fvtt-battle-state.ps1` 距离计算默认只测当前行动者到存活目标（23 人 506→22 次）、全量上三角 253 次、新增 `-Quick`/`-AllDistances` 及跨场景/回合一致性校验；`fvtt-combat-runner.ps1` 接入前置 `Guard`（零血 PC 抛 `CHECK_DEATH_SAVE` 暂停不再误跳、弹窗拦截、移动边界/同高度占位/碰撞/全移动模式+账本上限校验、计划 JSON 预校验、修复 `postJs` 过滤 `speaker.token` 且 `$floor=$t0`、入账失败停止回读；支持 `-SkipGuard`/`-IgnoreDialogs` 及单 op `forceMove`/`forceCost`）。
- **PL 模式防越权/防超游与真机修复**（`fvtt-pl-mode` + `fvtt-onboarding` + `deputy-common.ps1`）：基于真实 `Player2`（Foundry 13.351 / dnd5e 5.3.3 / MidiQOL 13.0.63）实测发现 Foundry 客户端会将 `permission=0` 敌方数据与隐藏棋子同步到浏览器内存，遂全面收紧插件侧防越权边界——① 恢复 `mode=pl` 硬隔离（`deputy-common.ps1` 抛 `PL_MODE_BLOCKED`、`fvtt-pl-common.ps1` 强制 `mode=pl`）与强制非 GM 账号（`PL_REQUIRES_NON_GM`、`fvtt-check.ps1` 对 GM 判 FAIL）；② 严格防超游读遮罩（`status.js`/`live.js`/`watch.js`/`actor.js` 彻底过滤 `hidden=true` 隐藏棋子，对 `permission < 2` 单位不读不输出精确 HP/AC，仅在 `displayBars=30/50` 时输出粗略百分比 `barPct`）；③ 恢复严格写白名单（PowerShell 与页面 JS 双重拦截，仅允许 16 个叙事/传记/外貌文本字段与物品描述 `system.description.value`，严禁改 HP/AC/法术位/资源/金币/等级/状态/装备数值）；④ 为 PL 开放独立监听 Chrome 窗口（`fvtt-launch-chrome.ps1` 使用独立 `chrome-profile-pl`）；⑤ `fvtt-pl-watch.ps1` + `watch.js` + `fvtt-pl-notify.ps1` 升级为 Foundry 原生 `Hooks.on('updateCombat'/'deleteCombat'/'createCombat')` 事件驱动唤醒 + 45s 心跳续租（默认 `-TimeoutSec 3600`，30 分钟长轮次减少 96%+ 进程开销）、新增 `-SkipTurnKey` 跨轮自动唤醒、多人团战前一位行动提醒 `PL_ON_DECK`（含 `-HighDensity` 5s 高频保底心跳）以及非阻塞右下角 WPF 现代扁平桌面提醒卡与 RMS 归一化铃声（`-NoPopup` 可关）；⑥ 决策提速：`battle-context` 按 `battleId` 缓存仅属于自己 token 的动作表（`-RefreshActions` 强刷），`fvtt-pl-recommend.ps1` 支持 `-Json` 直传免写临时文件；⑦ 修复真机无活动战斗时 `fvtt-pl-status.ps1 -Actions` 调 `battle-context --no-gm` 崩溃的问题、增强 CLI 异常详情提取、修复合成棋子 UUID 误改原型卡、修复 `show -Field` 对象乱码、修复多 op 部分执行误报未生效、`status/live` 补齐 dnd5e 5.x `itemUses` 与实测距离 `PL DIST`、0HP/待处理弹窗提醒并减少冗余 `identity.js` 往返。
- **离线回归与发布门禁**：新增 `tests\dm-session-selftest\`（Node 离线测试 `session.test.cjs` + 全仓库 `.ps1`/PL JS 语法检查 + mock CLI 测试），扩充 `tests\pl-mode-selftest\` 覆盖新增修复项；`release.ps1` 发布前自动执行全部三组离线回归。
v0.4.3 — 2026-12-19。新增发布脚本 `release.ps1`：发布新版本时一条命令完成「校验版本/README/tag → 36 项离线回归 → build 出 release zip → git commit/tag/push → install.ps1 更新运行环境 `D:\DND\5E\.agents\skills` → 校验哈希一致」。明确分工：**仓库 `skills\` 是唯一源；skill 使用期间只读已安装副本、不复制；只有发布时才更新 DND 目录下的 skill**。修复 `install.ps1`：已存在的同名 skill 目录整体替换（先删旧目录再复制），不再嵌套；`MAINTAINING.md` 补发布流程。
v0.4.2 — 2026-12-19。为接手维护补自述：新增包根 **[MAINTAINING.md](MAINTAINING.md)**（源/产物目录、构建、测试入口、关键设计、坑与未验证项）与可运行构建脚本 **[build.ps1](build.ps1)**（`-CheckOnly` 校验 skills 与源一致；默认同步 + 校验 manifest + 按 `manifest.version` 打包 zip）。无行为变更；PL 离线自测仍 36 项通过。
v0.4.1 — 2026-12-19。按用户反馈调整身份/权限设计：**每次会话启动先问身份（DM 默认 / PL 玩家）**，新增 `fvtt-onboarding\scripts\fvtt-mode.ps1 -Mode dm|pl` 写 `mode`；`onboard.ps1` 交互时也会先问身份。**权限交给 Foundry 账号**：移除 `deputy-common.ps1` 的 `mode=pl` 拦截、移除 PL 脚本的 `mode=pl` 强制与 `PL_REQUIRES_NON_GM`/`PL_WATCH_REFUSED` 拒绝；`fvtt-pl-actor.ps1` 取消字段白名单，任意字段/路径可尝试（`-Field`/`-Set`/`-PatchFile`，`-Item` 不限字段），仍保留默认预演、确认后 `-Apply`、回读与回执；`fvtt-check.ps1` 的 PL 分支对 GM 账号只 WARN 不 FAIL。保留用户明确要求：PL 不另开浏览器窗口（`fvtt-launch-chrome.ps1` 在 `mode=pl` 时仍拒绝）、默认不自动执行、执行不自动过回合。离线自测更新为 36 项通过。
v0.4.0 — 2026-12-19。新增 **PL（玩家）模式**：新 skill `fvtt-pl-mode`（`fvtt-pl-status.ps1`、`fvtt-pl-actor.ps1`、`fvtt-pl-watch.ps1`、`fvtt-pl-recommend.ps1`、`fvtt-pl-execute.ps1`、`fvtt-pl-common.ps1` + 页面端 JS）、包根 `PL-MODE.md`；`.fvtt-assistant.json` 新增 `"mode": "gm"|"pl"`（缺省 gm；`FVTT_MODE` 可临时覆盖）——`mode=pl` 时所有 GM/副 DM 脚本（`deputy-common.ps1`）直接拒绝；`fvtt-check.ps1` / `fvtt-onboard.ps1` 支持 `-Mode pl`（只读 `--no-gm` 探测，**不启动浏览器**；体检看账号是否非 GM、dnd5e、是否有自己拥有的 Actor）；PL 模式与玩家本人同账号、同浏览器会话，默认只监听+推荐，玩家明确同意后一键执行（`execute-turn --no-gm`、`advance=false`），不写账本、不替玩家过回合。离线自测 34 项通过；真实玩家账号待实测。
v0.3.4 — 2026-12-19。新增 **[DEPENDENCIES.md](DEPENDENCIES.md)**：ArcaneDesk CLI（必需）+ 上游技能、**5E 不全书搜索服务**（可选）的完整安装/配置/验证/排障；ONBOARDING 与 `fvtt-onboarding` SKILL §1（含 §1.5 不全书步骤、`FVTT_RULES_URL` / `DATA_JS` 客户端变量）同步；`fvtt-check.ps1` 顺带探测 5E 不全书服务与 Python+Pillow（可选，只提示、不计 FAIL）。
v0.3.3 — 2026-12-19。`fvtt-actor-create` 增加**模板类型判断**：默认一律建 NPC 模板（`actorType=npc`，怪物/NPC/普通角色）；只有用户明确说“玩家角色 / 冒险者 / 给自己（队友）车卡 / PC / 我的角色”之类才建 `character`；含糊就按 NPC 并在交付时说明；`actor-get` 回读 `type` 核对；`fvtt-build-actor-create.ps1` 的输出加 TEMPLATE 提示行。
v0.3.2 — 2026-12-19。`fvtt-make-token.py` / SKILL：**找不到脸或主体无脸时的降级**——新增 `--subject` 主体锚点框（语义同 `--face`，输出 `cropMode=subject`）；脚本不做人脸检测、判断靠看图；无脸主体按锚点框居中，多主体/分不清/图太糊则问用户，用户不选就跳过 token（不硬猜、不上传错误头像）。
v0.3.1 — 2026-12-19。`fvtt-make-token.py` 强调并强制**面部居中**：新增 `--face "x,y,w,h"`（头部框：发顶→下巴）自动把脸放到画布正中心、头高占 512 画布的 40%（约可见圆的 47%）；不给取景参数直接 `FRAMING_REQUIRED`，不再默默中心裁切；输出 `faceCheck`（居中偏差/头高占比/离圆环余量）；SKILL §3 加了硬要求、错误示范与 `read_image` 复核清单；旧样例作废。
v0.3.0 — 2026-12-19。新增 `fvtt-actor-create`：创建 Actor 的流程 + “没头像时询问用户 → 裁 512×512 → 圆环 PNG 蒙版 → 圆形 token”步骤；自带 `fifthed_border_medium.png` 边框素材（授权未核实，见 skill 的 assets/README.md）与 `fvtt-make-token.py` / `fvtt-build-actor-create.ps1` / `fvtt-actor-set-token.ps1`。`n新增新用户入口（`fvtt-onboarding` 技能 + `ONBOARDING.md` + `onboard.ps1`/`check.ps1`/`fvtt-check.ps1`/`fvtt-launch-chrome.ps1`）；同步工作区最新技能（含 `fvtt-active-effects`、`fvtt-deputy-template.ps1`、后台节流 bring-front 等实测更新）。
v0.1.0 — 2026-12-19。基于作者本机实测整理；可迁移化后的首版（10 个技能）。

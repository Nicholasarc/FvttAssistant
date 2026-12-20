# Changelog

本文件记录 FVTT Assistant 的**当前开发进度、已知问题、下一步待办与版本变更**，供每次新会话快速接手。

> 规范：详见 [MAINTAINING.md](MAINTAINING.md)「更新日志与会话交接规范」。每次功能提交或发布版本时，同步更新本文件的 `Unreleased` / 对应版本节。

## [Unreleased]

### 当前进度
- v0.7.0（方案 1：全量 CLI 化 + 4 Skill 收束 + 本机副本清理）已完成并提交。
- 所有非战斗能力（连接体检 `check`、专用 Chrome 启动 `launch`、一键引导 `onboard`、场景/Token/账本/移动/模板/AoE/手动兜底/Effect/监听、公用角色卡 `fvtt actor` 含原生 `Actor.create`/`FilePicker.upload`/内嵌 Item CRUD、Plutonium 导入、规则检索、离线汉化 `fvtt translate`）均已原生实现，不新增任何 `arcanedesk-cli` 依赖。
- 战斗引擎抽象接口 [cli/src/core/combat-engine.ts](cli/src/core/combat-engine.ts) 已建好，外部 `arcanedesk-cli` 调用已完全收口到 [cli/src/core/arcanedesk.ts](cli/src/core/arcanedesk.ts) 的战斗委托方法，准备进入 **第二阶段：原生战斗引擎重构，彻底脱离 `arcanedesk-cli`**。

### 已知问题 / 待改进
1. **v0.7.0 新增原生 CDP 命令尚待真实 Foundry 实测**：`fvtt check`、`fvtt actor create --apply`、`fvtt actor set-token`、`fvtt actor item *`、`fvtt-dm plutonium *` 目前已通过离线 Fake CDP 回归（`extended-cli.test.ts` 16 passed），但尚未在真实 Foundry 13.351 / dnd5e 5.3.3 世界跑实机验收（重点核对 `FilePicker.upload` 与 `Plutonium` CDN 拉取）。
2. **宿主 Job Object 会回收 detached 弹窗子进程**：部分 Agent 宿主在 `watch` 退出时会杀死进程树，导致 `notify.ts` 的 `detached` `powershell.exe` 来不及启动。
3. **`cast-prompt` 弹窗可能开在后台 Chrome 窗口**：已加 `bringToFront()` + `window.focus()` + 同名去重，但如果 Chrome 本身在系统后台，Windows 仍可能只闪烁任务栏而不强制抢焦点。
4. **Windows PowerShell 调 `fvtt*.cmd --json` 会被 `cmd.exe` 剥离双引号**：推荐 Windows 下始终使用 `--file <path>`。
5. **待补自动化测试**：`cast-prompt` 与 `notify-win.ps1` 交互按钮目前靠真机实测，尚未加入离线回归 harness。

### 下一步待办（新会话直接从这里接手：第二阶段 · 原生战斗引擎去 `arcanedesk-cli`）
- [ ] **Step 2.1（接通引擎切换层）**：将 `cli/src/dm/{action,actions,runner,state,template}.ts` 与 `cli/src/pl/{execute,recommend,state}.ts` 改为经 `getCombatEngine(cfg)` 调用，支持 `.fvtt-assistant.json` 的 `"engine": "native" | "arcanedesk"` 双轨切换。
- [ ] **Step 2.2（原生战斗上下文与回合推进）**：在 `cli/src/core/native-combat.ts` + 浏览器脚本中实现 `nextDmTurn`（`game.combat.nextTurn()`）与原生 `getTurnContext` / `getBattleContext` / `getTokenActions`（从 `game.combat` + `actor.items` + `item.system.activities` 生成标准化动作表与 `inputContract`；PL 路径从页面源头直接物理隔离敌方数据，无需二次清洗）。
- [ ] **Step 2.3（原生战斗执行引擎）**：实现原生 `useDmAction` / `executeDmTurn` / `executePlTurn`——复用 `cli/src/dm/browser/template.js` 已跑通的 `CdpSession.bringToFront()` + `updateTokenTargets` + `activity.use({ midiOptions: { workflowOptions }, spell })` + `MidiQOL` workflow 完成/弹窗挂起（`RESOLVE_DIALOG`）检测 + 前后 HP/tempHP/状态/法术位 `tokenDiffs` 采集；PL 路径继续硬锁 `advance=false` 与非 GM 校验。
- [ ] **Step 2.4（离线回归 + 真实 Foundry 双轨实测）**：补齐 `NativeFoundryEngine` 离线单测；在真实 Foundry `13.351` / `dnd5e 5.3.3` / `Midi-QOL 13.0.63` 实测 DM 怪群战斗与 PL 攻击/施法/升环/反应/弹窗，同时顺带实机验收 v0.7.0 新增的 `fvtt check` / `fvtt actor create & set-token` / `fvtt-dm plutonium`。
- [ ] **Step 2.5（拔掉 `arcanedesk-cli` 依赖）**：实机验收稳定后移除 `cli/src/core/arcanedesk.ts` 外部依赖，更新 `DEPENDENCIES.md` / `manifest.json`，升级发布 **v1.0.0**。
- [ ] 可选：在 `PL ACTIONS` 里标注当前法术位已空的法术（避免 3 环已空时误推荐 `Fireball`/`Fly`/`Counterspell`）。

---

## [v0.7.0] - 2026-12-20

### 核心变更（全量 CLI 化 + 14→4 Skill 瘦身收束 + 本机多副本清理；离线全量回归 103 项全绿）
- **剩余旧 Skill 能力全量 CLI 化（原生 CDP / 纯离线，零新增 `arcanedesk-cli` 依赖）**：
  - 入口与连接：`fvtt onboard`、`fvtt launch`（独立 `chrome-profile[-pl]` + 仅 `127.0.0.1`）、`fvtt check`（原生 CDP 体检，替代 `arcanedesk-cli tabs/doctor/world-info`）；根目录 `onboard.ps1` / `check.ps1` 改为薄转发器。
  - 公用角色卡域（DM & PL 共享 + 统一 `mode` 策略门禁）：新增顶层 `fvtt actor`（`cli/src/actor/`）覆盖 `list / show / set / item <list|show|backup|copy|create|update|delete> / make-token / create / set-token / translate`。PL 模式自动收紧至仅本人 `isOwner` + 叙事白名单，硬拒 GM 专属操作（`PL_MODE_BLOCKED`）；DM 模式支持原生 CDP `Actor.create`（`requestId` 幂等防重）与 `FilePicker.upload`。原有 `fvtt-dm actors` 与 `fvtt-pl actor` 保留无缝兼容。
  - 离线人物卡汉化：新增 `fvtt translate <extract|apply|compare|lookup|passage|glossary>` 与公共语料模块 `cli/src/core/corpus.ts`，硬锁 `class/subclass/race/background` 与 0 违规校验。
  - DM 备团与效果补齐：新增 `fvtt-dm plutonium <candidates|statblock|import>`、`fvtt-dm scene grid-preview`、`fvtt-dm rules --content <index> / --local`、`fvtt-dm effect templates / --template <name>`；静态资产与 Python 辅助脚本收口至 `cli/assets/` 与 `cli/src/helpers/`。
  - 战斗解耦边界：新增 `cli/src/core/combat-engine.ts` 接口，为第二阶段彻底脱离 `arcanedesk-cli` 做好接口隔离。
- **Skill 体系收束与本机清理**：
  - 原 14 个 `fvtt-*`（106,813 字符正文 + 53 个旧脚本）收束为 **4 个精简核心 Skill**（`fvtt-onboarding`、`fvtt-dm`、`fvtt-pl`、`fvtt-actor`，合计 9,556 字符、降重 91.1%、0 遗留脚本），深度知识无损下沉至按需读取的 `references/`。
  - `install.ps1` 新增 `-LinkCli`（开发态全局垫片直指仓库源码，免复制）与 `-CleanObsolete`；同步更新 `manifest.json`、`build.ps1`、`release.ps1`、`README.md`、`DEPENDENCIES.md`、`MAINTAINING.md`。
  - 本机重复副本清理（备份于 `C:\Users\nicho\.fvtt-assistant\backup\cleanup-20261220\`）：移出 `~/.claude/skills` 与 `~/.codex/skills` 中全部 21 个 `fvtt-*/arcane*` 副本，移出 `D:\DND\5E\.agents\fvtt-cli` 重复副本，将 `D:\DND\5E\.agents\skills` 同步为 4 个精简 `fvtt-*`（0 个上游 `arcane-*`），完整保留 `chrome-profile*`。
- **离线回归与构建门禁全绿**：
  - `tests/pl-mode-selftest/pl-cli.test.ts`：**53 passed, 0 failed**
  - `tests/dm-cli-selftest/dm-cli.test.ts`：**34 passed, 0 failed**
  - `tests/cli-extended-selftest/extended-cli.test.ts`（新增）：**16 passed, 0 failed**
  - `tests/dm-session-selftest/session.test.cjs`：**PASS**
  - `tests/dm-session-selftest/run-tests.ps1`：**SYNTAX_AND_GUARD_OK**（含 `skills/` 零旧脚本守卫）
  - `build.ps1 -CheckOnly`：**CHECK-OK**

---

## [v0.6.1] - 2026-12-20

### 核心变更（离线回归 + 真实 Foundry 13.351 / dnd5e 5.3.3 + 干净子代理对比实测全通过）
- **DM 薄 CLI 补齐战前/备团与快速布场层（5 个新子命令，总计 19 个子命令，零临时 `.js`、零第三方依赖、单 CDP WS 直连）**：
  - `fvtt-dm scene [show|list|capture] [--ascii]`：非战斗态直接读取场景尺寸、0-based 可玩格网范围（自动兼容 `sceneRect` 偏移）、已有 Token、墙体数与紧凑 ASCII 格网图，并支持 CDP 原生 `Page.captureScreenshot` 截屏。
  - `fvtt-dm actors [list|show]`：紧凑角色/怪物目录（46 个 Actor 仅 ~3.4KB，替代 600KB+ 原始 JSON 拉取），内置 2024 CR→XP 与自动异常标记（`hp_gt_max`、`huge_temp_hp`、`extreme_ability`、`zero_speed`、`test_name`、`hp_max_zero`、`no_items`/`no_activities`），支持 `--type`/`--folder`/`--min-cr`/`--max-cr`/`--search`/`--anomalies-only` 与精简战力卡 `show`。
  - `fvtt-dm token <list|spawn|update|remove|validate>`：防呆批量部署与校验——内部使用 `await actor.getTokenDocument(overrides)` 并强制写入 `actorId`（彻底杜绝 `prototypeToken.toObject()` 漏 `actorId` 导致的空壳 Token 返工），写入前自动校验越界与新旧重叠、提示跨墙，写入后自动回读验证并打印一键 `ROLLBACK` 命令。
  - `fvtt-dm encounter budget`：内置 2024 DMG 预算与 CR→XP 表（无多怪倍数），支持纯离线快算（`--party 6,6,6 --crs 5,3,1,1`）与直连读取队伍血量/怪物异常预警（`PARTY_WOUNDED` / `LOW_HP_PC` / `ACTION_ECONOMY`）。
  - `fvtt-dm journal <list|create|update|delete>`：默认仅 GM 可见（`ownership.default=0`），支持纯文本/简易 Markdown 自动转 HTML。
  - `fvtt-dm state`：无活动战斗时仍输出 `NO_ACTIVE_COMBAT`，并附带 `fvtt-dm scene` / `fvtt-dm actors` 引导提示。
- **Skill 规范重构与修坑**：
  - 重写 `skills/fvtt-encounter-design/SKILL.md`：区分「快速布场（Quick Stage，默认 4 步、严禁主动写 GM 日志/本地 `.md`/Pillow 标注图/临时 `.js`）」与「完整遭遇设计（Full Design）」，删除 `prototypeToken.toObject()` 坑示例，全局统一 0-based `(col, row)` 格坐标。
  - 同步更新 `skills/fvtt-deputy-dm/SKILL.md` 与 `skills/fvtt-combat-dm/SKILL.md` 的 `fvtt-dm` 子命令表。
- **离线回归 + 真机实测全通过**：
  - 离线测试：`tests/dm-cli-selftest/dm-cli.test.ts` 新增 `D14a`–`D14e` 后 **`34 passed, 0 failed`**；`tests/pl-mode-selftest/pl-cli.test.ts` **`53 passed, 0 failed`**；`tests/dm-session-selftest/session.test.cjs` **`PASS`**；全量 27 个浏览器端 JS async 语法检查通过。
  - 真机实测（Foundry `13.351` / `dnd5e 5.3.3` / 真实 46-Actor 场景「科沃斯村」）：`scene` / `actors` / `actors show` / `encounter budget` / `token spawn|remove|validate` / `journal create|delete` / `scene capture` 全部一次通过；以全新干净上下文子代理按原话指令实测布场（8 条 `fvtt-dm` 命令、0 个 `.js` 临时脚本、0 次返工、1 分 52 秒 / ~257K total tokens、`overlaps=0, oob=0, unbound=0` 一次验收通过）。

---

## [v0.6.0] - 2026-12-20

### 核心变更（离线回归 + 真实 Foundry 13.351 / dnd5e 5.3.3 / Midi-QOL 13.0.63 / DAE 13.0.28 全链路实测通过）

#### 1. DM 侧统一 Node 24/TS 薄 CLI（`fvtt dm` / `fvtt-dm`）与顶层模式选择（`fvtt mode`）—— 已实现 + 离线 & 真机全链路实测通过
测试环境：Foundry `13.351` / `dnd5e 5.3.3` / `MidiQOL 13.0.63` / `DAE 13.0.28` / `arcanedesk-cli 0.3.1` / Node.js `v24.19.0`，GM 账号 `Agent`，3 个临时独立棋子（`unlinked`）隔离沙盒，测后已全量清理。
- **顶层身份/模式选择命令（`fvtt mode` / `cli/src/core/mode.ts`）**
  - 支持 `fvtt mode`（交互终端弹出 `[1] DM（默认） / [2] PL（玩家）` 菜单选择；非交互终端安全输出当前模式不挂起）、`fvtt mode dm|pl|show`、`--interactive`、`--config`、`--json`，写 `.fvtt-assistant.json` 的 `mode` 并保留其他字段。真机验证 `mode=pl` 下 `fvtt-dm` 立即抛 `PL_MODE_BLOCKED`。
- **DM 侧完整薄 CLI（`cli/bin/fvtt-dm.ts` + `cli/src/dm/*`，14 个子命令，零第三方依赖，直连 CDP 单 WebSocket 复用）**
  - 只读 / 会话 / 监听：`state`（`--quick` 229ms、`--all-distances --list-actions` 674ms）、`actions`（330–541ms）、`uses`（139–242ms）、`session <audit|snapshot|options|start|watch|collect|stop|finish|report|reset>`（全生命周期 123–407ms；实测真实链接原卡 PC `布琳`/`雷恩`/`伊芙` + NPC 混编开战、`--require-unlinked` 拒链接卡、观察器准确捕获链接 PC `updateActor` 与 0HP 变化、`finish` 校验后仅删指定 Combat、`reset` 还原独立 PC）、`watch`（单 WS `Hooks.on('updateCombat'/'deleteCombat'/'createCombat'/'createChatMessage'/'updateChatMessage')`：真机发现 Midi-QOL 在 `updateChatMessage` 才回填命中目标，补充监听 `updateChatMessage` 并对 `targets` 去重后，不需过回合即可实时唤醒 `WATCH_TRIGGER via=updateChatMessage`）。
  - 核心写操作与账本：`ledger <show|init|spend|record|override|sync|journal|reconcile>`（187–428ms；预算超限 `BUDGET_EXCEEDED` 与 GM Journal 实测通过）、`move`（248–559ms；`--dry-run` 检出 `OA-CANDIDATE`、`--disengage` 扣附赠并隐藏 OA）、`action`（579ms 拦截 `Fireball` `placed-template` 并引导 `template`；1230–1396ms `Fire Bolt`/`Longsword` 实测走 midi + 扣账；269ms `legendaryResistance` 纯记账；修复 dnd5e 5.3.3 `activities.toObject()` 默认 `ad.name` 为空导致打印 `undefined` 的展示问题）、`run`（1691–1791ms 单 WS 复用 Guard + `move` + `bonus:disengage` + 真实攻击 `Longsword d20=17 total=25 hit=true dmg[1d8+5=9]` + `advance`；实测 Guard 准确拦截 `OCCUPIED` / `MOVEMENT_LIMIT` / 0HP 链接 PC `CHECK_DEATH_SAVE` 暂停，0HP NPC `双头巨人` 自动 `SKIP`）。
  - AoE / 手动兜底 / 效果 / 规则：`template`（CDP 原生 `Page.bringToFront` + Midi-QOL `Fireball` 全链 **2.02s** 完成，对比原 PS1 版 5.4s 提速 2.7 倍，双目标豁免/扣血/扣 3 环位/自动 `DEFEAT-SYNC` 全通过）、`aoe`（455ms 手动多目标豁免 + `DEFEAT-SYNC` + 聊天卡）、`manual <damage|heal|temp|set-hp|consume|condition|deathsave|chat>`（276–634ms 全模式实测通过，含原生 `rollDeathSave` 与修复 `--add`/`--remove` 含同一条件时的冲突 bug）、`effect <list|show|create|delete>`（241–274ms，DAE `allValidSpecKeys` 校验与 `applied=true` 实测通过）、`rules <keyword>`（直连本地 5E 不全书命中 332 条）。
  - 严格隔离与兼容：强制 `mode=gm`（`PL_MODE_BLOCKED`）与 GM 账号（`DM_REQUIRES_GM`）；所有修改账本的命令统一镜像写入 `<ledgerDir>\<battleId>\ledger.json`；保留全部原 `.ps1` 脚本兼容，新增免 PATH 兜底启动器 `skills/fvtt-combat-dm/scripts/fvtt-dm.mjs`；更新 `install.ps1`（`fvtt-dm.cmd` 垫片）、`build.ps1`、`release.ps1` 与相关 `SKILL.md`。
- **离线自测全绿**：
  - 新增 `tests/dm-cli-selftest/dm-cli.test.ts`（零依赖 Fake CDP + mock `arcanedesk-cli` + mock 规则 HTTP 服务）：**`29 passed, 0 failed`**（已接入 `release.ps1` 门禁）。
  - `tests/pl-mode-selftest/pl-cli.test.ts`：**`53 passed, 0 failed`**。
  - `tests/dm-session-selftest/session.test.cjs`：**`PASS`**；全量浏览器 JS async 语法检查（23 个）与 `.ps1` AST 语法检查（42 个）通过。

#### 2. PL 侧薄 CLI 增强（`81513a2`，已实现 + 真机实测通过）
测试环境：Foundry `13.351` / `dnd5e 5.3.3` / `MidiQOL 13.0.63` / `arcanedesk-cli 0.3.1` / Node.js `v24.19.0` / Windows PowerShell `7.7.1`，非 GM 玩家账号，双遭遇（`g97BL2F7Q5lJSd3L` & `pCKUiRtmQrVti9Az`）。

- **常态待机与自动启停监听（`fvtt-pl watch --standby`）**
  - 无战斗时挂单条 WebSocket 监听 `Hooks.on('createCombat'/'updateCombat')`；检测到新遭遇开启立即唤醒 `PL_BATTLE_STARTED` 并切入战斗监听。
  - 战斗结束（`PL_ENDED`）自动退出战斗监听并切回 `--standby` 待机。
- **DM 手动回退回合序（倒序）保护**
  - `watch.js` / `watch.ts` 新增 `lastRound` / `lastTurn` 游标（支持 `--last-round` / `--last-turn`）。
  - 仅在回合序**严格向前**越过 `skipTurnKey` 时才清除它；回退时不清除，防止回退后再前进造成重复触发。
  - 倒序回退时附加 `rewound=true prev=R<p>:i<pt>`（`BRIEF_DELTA` 同步标注 `turn_rewound`）。
- **t-1（`PL_ON_DECK`）预取与预判**
  - `PL_ON_DECK` 复用同一条 CDP WS 顺手输出 `PL PREFS` / `PL BRIEF` / `PL DIST` / `PL ACTIONS`（可用 `--no-status` 关闭）。
  - `PL_MY_TURN` 仅对比 `BRIEF_DELTA`：无实质变数直接复用 t-1 预判。
- **玩家行动偏好（`fvtt-pl prefs`）**
  - 支持 `show` / `set` / `reset`，保存于 `<stateDir>\pl\prefs.json`：`resource`（`conserve`/`balanced`/`burst`）、`priority`（`damage`/`heal_first`/`control`/`survive`）、`avoid-friendly-fire`、`action-panel`（**默认关闭 `false`**）、`notes`。
  - `status` / `PL_MY_TURN` / `PL_ON_DECK` 自动附带 `PL PREFS` 行。
- **防超游阵营分队与战术简报（`PL BRIEF` / `BRIEF_DELTA`）**
  - 基于 Foundry 公开阵营字段安全分队：`mine` → `token.disposition`（`1=friendly` / `-1=hostile`）→ `hasPlayerOwner` / `character` → `neutral`，避免误把无观测权限的队友当敌人。
  - 严禁泄露非 `observable` 单位的精确 HP/AC；仅统计队伍健康度、敌方存活/倒下/`bloodied` 与快照间变化（`newly_down`、`newly_defeated`、`newly_entered`、`hp`、`cond`）。
- **30s 桌面提醒卡与可配置快捷行动面板（`notify-win.ps1`）**
  - 默认停留时长由 `8s` 改为 **`30s`**（新增 `watch --popup-ms`），支持点击关闭与满 30s 自动关闭，提示音可完整播放。
  - 弹窗文案保持简洁（`快轮到你的回合了` / `到你的回合了！`）。
  - `notify-win.ps1` 支持 `-RecId` / `-OptionsJsonB64` / `-SelectionFile` 合并可点击按钮（默认关闭，随 `panel=on` 启用）；点击输出 `PL_PANEL_SELECT`，关闭/超时输出 `PL_PANEL_DISMISSED` / `PL_PANEL_TIMEOUT`（修复了 `ControlTemplate` 缺 `xmlns:x` 的 XAML 报错）。
- **PL 施法红线与 `fvtt-pl cast-prompt`**
  - 明确 PL 模式是副驾而非代打：凡涉及施法（即使经快捷指令/面板按钮），只弹出原生施法确认框，**不代放模板、不代掷骰子、不跳过确认**。
  - 新增封闭枚举经审计命令 `fvtt-pl cast-prompt --item <id|名>`（支持 `bringToFront()` 去重与聚焦）；真机验证可正常唤起 `Fireball` 原生确认框。
- **规范与测试**
  - `skills/fvtt-pl-mode/SKILL.md` 更新：表格置顶决策排版、深度动作经济思考（对齐 `fvtt-combat-pc` 核对环位/专注/超魔）、施法红线、t-1 预判、宿主子进程树回收兜底拉起 `notify-win.ps1`。
  - 离线自测：`tests/pl-mode-selftest/pl-cli.test.ts` **`53 passed, 0 failed`**（新增 C30~C33）；`tests/dm-cli-selftest/dm-cli.test.ts` **`29 passed, 0 failed`**；`tests/dm-session-selftest/run-tests.ps1` **`PASS`**。

---

## [v0.5.0] - 2026-12-19（commit `3ba1719`）
- 新增零依赖 Node 24/TS 薄 CLI `fvtt-pl` / `fvtt`（直连 CDP、不暴露 `debug-eval`、`Hooks.on` 事件驱动监听、异步 WPF 提醒卡）。
- 保留兼容原有 `skills\fvtt-pl-mode\scripts\fvtt-pl-*.ps1` 脚本。
- 升级 `install.ps1` / `build.ps1` / `release.ps1` 与 `tests/pl-mode-selftest/pl-cli.test.ts`（43 项回归）。

## [v0.4.4] - 2026-12-19（commit `e87ce54`）
- 强化 PL 模式隔离、防越权/防超游与 `fvtt-session.ps1` / DM 离线回归。

## [v0.4.3] - 2026-12-19（commit `03c403a`）
- 发布维护更新（详见 `git show 03c403a`）。

## [v0.4.2] - 2026-12-19（commit `83b3f69`）
- 初始提交：14 个 `fvtt-*` 技能、PL 模式、离线测试与构建脚本。

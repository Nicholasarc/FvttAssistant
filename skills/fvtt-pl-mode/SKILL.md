---
name: fvtt-pl-mode
description: FVTT Assistant 的 PL（玩家）模式：通过直连 CDP 的 Node 薄 CLI `fvtt-pl` 为玩家提供严格受限、防越权且防超游的适度辅助——查看自己角色卡并仅修改白名单内的叙事/传记/外貌/物品描述文本、通过 Hooks.on 事件驱动持续跨轮监听并弹右下角提醒、基于可见情报推荐战术，在玩家当次明确同意后委托 arcanedesk-cli 一键执行（advance=false）。每次会话启动先问身份（DM 默认 / PL 玩家）；PL 强制 mode=pl、强制非 GM、不暴露 debug-eval。当用户选择 PL 身份、说「我是玩家」「帮我改背景/外貌」「轮到我时提醒我」「推荐一下这回合怎么打」「执行 A」时使用。
---

# FVTT Assistant · PL（玩家）模式（v0.5.0）

> 基线：Node.js 24.x + Foundry 13.x + dnd5e 5.x + midi-qol 13.x + 外部依赖 `arcanedesk-cli >= 0.3.1`。
> 优先用 `fvtt-pl`（PATH 全局垫片，或兜底 `node <本 skill 目录>\scripts\fvtt-pl.mjs`）；同目录旧版 `fvtt-pl-*.ps1` 仍保留兼容。

## 1. 身份与硬性红线

1. **会话开头必问身份**：先问「这次您是 DM（默认）还是 PL（玩家）？」；未答按 DM。答 PL 先跑 `fvtt-onboarding\scripts\fvtt-mode.ps1 -Mode pl`（每次启动重问，不沿用）。
2. **硬隔离 + 强制非 GM**：`mode=pl` 时 GM/副 DM 脚本硬拒（`PL_MODE_BLOCKED`）；`fvtt-pl` 强制 `mode=pl`（`PL_MODE_NOT_ACTIVE`）且页面内强制 `game.user.isGM !== true`（`PL_REQUIRES_NON_GM`）。
3. **不暴露 `debug-eval`**：`fvtt-pl` 直连 CDP 只运行内置经审计脚本，**绝不提供** `debug-eval`；PL 模式下严禁手动调用 `arcanedesk-cli debug-eval` 或任何 GM 脚本。
4. **严格防超游读遮罩**：彻底过滤 `hidden === true` 隐藏棋子；对 `!isOwner && permission < 2` 单位不读不输出精确 HP/AC/物品/抗性，仅在 `displayBars=30/50` 时显示粗略 `bar=~XX%`。
5. **严格写白名单（CLI + JS 双重拦截）**：`actor set` 仅允许修改自己拥有（`isOwner`）角色卡的 16 个纯文本叙事/外貌字段（`system.details.biography.value/public`、`appearance`、`trait`、`ideal`、`bond`、`flaw`、`alignment`、`gender`、`eyes`、`height`、`faith`、`hair`、`skin`、`age`、`weight`）与物品描述（`system.description.value`，string ≤ 20000），严禁修改任何数值/资源/金钱/等级/状态/装备数值（`PL_FIELD_NOT_ALLOWED`）。
6. **默认不执行 + 禁重放 + 施法由玩家亲自操作**：
   - 必须看到方案并获玩家当次明确同意（「执行 A」或点击快捷按钮）后才可 `--confirm`；执行硬锁定 `advance=false`（绝不自动过回合）。遇 `indeterminate`（exit 5）立刻停止并**禁止重放**。
   - **PL 施法红线**：在 PL 模式下，即使通过快捷指令或弹窗按钮触发，**凡涉及施法，助手最多只弹出施法确认/提示**；**放置测量模板、选择升环/超魔、投掷命中/伤害/豁免数值一律由玩家在 Foundry 内亲自操作，助手不代为结算**。

## 2. `fvtt-pl` 命令速查

| 子命令 | 常用参数 | 作用 |
|---|---|---|
| `fvtt-pl status` | `[--actions] [--refresh-actions] [--full] [--json]` | 只读状态：身份、战斗回合、我方资源/法术位/`itemUses`/距离 `PL DIST`、已保存偏好 `PL PREFS` 与战术简报 `PL BRIEF` / `BRIEF_DELTA`（严禁泄露敌方精确 HP/AC）；`--actions` 缓存并列出我方可 `execute-turn` 动作 |
| `fvtt-pl prefs` | `show [--json]` / `set [--resource conserve\|balanced\|burst] [--priority damage\|heal_first\|control\|survive] [--avoid-friendly-fire true\|false] [--action-panel true\|false] [--notes "..."]` / `reset` | 持久化玩家本地行动风格与是否启用快捷行动弹窗面板（`action-panel` 默认关闭 `false`），后续 `status`/`PL_MY_TURN` 自动带上 |
| `fvtt-pl actor` | `list` / `show (--actor <id\|名> \| --token <tid>) [--item ...] [--field ...]` / `set ... (--set k=v \| --patch-file <f>) [--apply]` | 查卡任意字段；改卡仅限白名单叙事文本，默认 `PL SET-DRYRUN` 预演，确认后 `--apply` 回读落回执 |
| `fvtt-pl watch` | `[--battle-id <id>] [--standby] [--skip-turn-key <k>] [--skip-on-deck-key <k>] [--last-round <n>] [--last-turn <n>] [--high-density] [--no-on-deck] [--no-popup] [--popup-ms 30000] [--timeout 3600]` | 单 WebSocket 直连 CDP + `Hooks.on` 毫秒级事件唤醒（`--standby` 常态零成本待机捕获 `PL_BATTLE_STARTED`，45s 心跳自清理，含回合倒序保护 `rewound=true`，3+ 人团战前一位行动弹 `PL_ON_DECK` + 右下角桌面提醒卡，默认保持 30s / 点击关闭） |
| `fvtt-pl cast-prompt` | `--item <id\|名> [--actor <id\|名> \| --token <tid>] [--activity <id\|名>]` | **施法协同入口**：仅在 Foundry 为玩家弹出原生的法术/物品使用确认框，绝不代放模板、绝不代掷骰子、绝不跳过确认 |
| `fvtt-pl recommend` | `(--json '<json>' \| --file <p>) [--ttl 900] [--refresh-actions]` | 校验当前自己回合、`immediate` 动作与可见目标，落 `<stateDir>\pl\recommendations\r-*.json`（不执行） |
| `fvtt-pl execute` | `--rec-id <r-...> --option <A> [--confirm \| --dry-run]` | 无 `--confirm` 只预检（exit 3）；`--confirm` 复核回合后逐 op 委托 `execute-turn --no-gm`（`advance=false`）并回读落回执 |

- **退出码（`execute`）**：`0` 完成/DRYRUN；`3` `NEEDS_CONFIRM`；`4` `STALE`/`EXPIRED`/`CONSUMED`/`MANUAL`；`5` `STOP-INDETERMINATE`（**禁止重放**）；`1` `REJECTED`/错误。
- **专用 PL 浏览器**：若 CDP 端口未开，调 `fvtt-onboarding\scripts\fvtt-launch-chrome.ps1` 启动独立 `chrome-profile-pl` 调试窗口，由玩家自行用玩家账号登录（不索要密码、不替登录）。

## 3. 战斗循环（监听 → 推荐 → 确认 → 执行）

1. **读状态 + 常态待机 / 自动启停监听**：跑 `fvtt-pl status --actions`。
   - 若世界里已有进行中的战斗（`battle` 非空且 `started=true`）且不是我的回合，**自动在后台启动** `fvtt-pl watch --battle-id <id>`（无需等用户再催）。
   - 若当前**无战斗**，在后台挂一个零轮询成本的**常态待机检测** `fvtt-pl watch --standby --no-popup`（基于 `Hooks.on('createCombat'/'updateCombat')`）；一旦 DM 开启新遭遇会立刻唤醒 `PL_BATTLE_STARTED`。
   - 若尚未问过行动偏好，可先问一句玩家风格并用 `fvtt-pl prefs set ...` 保存（resource：`conserve`/`balanced`/`burst`；priority：`damage`/`heal_first`/`control`/`survive`；`avoid-friendly-fire`；备注）。
2. **后台监听、`PL_ON_DECK` 与回合倒序保护**：
   - `watch` 收到 `PL_BATTLE_STARTED` → 告知玩家「检测到新战斗开始，已自动开启战斗监听」，若 `mine=yes` 立即 `fvtt-pl status --actions` 并出推荐；否则立刻挂 `fvtt-pl watch --battle-id <id>`。
   - `watch` 收到 `PL_ON_DECK`（t-1 回合，3+ 人团战前一位正在行动；**默认已附带 `PL PREFS`/`PL BRIEF`/`PL DIST`/`PL ACTIONS`**）→ 立即提醒玩家准备出手，**在 t-1 窗口完成战术主体预判**（动作经济、升环 `input.spellLevel`、超魔/附赠动作、反应预留、模板法术风险，暂不调 `recommend`），同时并行续挂 `fvtt-pl watch --battle-id <id> --skip-on-deck-key <onDeckKey> --high-density`。
   - **宿主会回收子进程树时**：若 `watch` 退出后 detached 弹窗被宿主 Job Object 提前杀死，在收到 `PL_ON_DECK`/`PL_MY_TURN` 时并行以后台命令拉起 `powershell.exe -NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File <fvtt-cli>\src\core\notify-win.ps1 -TitleB64 ... -BodyB64 ... -TagB64 ... -Kind on_deck|my_turn -DurationMs 30000`；正文保持干净简短（`"快轮到你的回合了"` / `"到你的回合了"`，默认 30s 或点击关闭）。
   - **回合倒序保护**：若 `PL_MY_TURN` / `PL_ON_DECK` 带 `rewound=true prev=R<p>:i<pt>`（或 `BRIEF_DELTA` 含 `turn_rewound`），说明 DM 手动回退了回合序（如点多了或回头补怪行为）：先明确提醒玩家「DM 回退了回合序，请确认是否要补行动，勿重复结算」，勿盲目重放上一轮推荐；`watch` 内部在回退时不会清掉已跳过的 `skipTurnKey`。
   - 收到 `PL_MY_TURN`（t 回合，默认已附带实时状态、`PL PREFS`、`PL BRIEF`/`BRIEF_DELTA`、距离与动作表）→ **只核对 `BRIEF_DELTA`（t-1 回合变数）**：若无实质影响（目标未倒地/未出射程、无新倒地队友、自己未残血/断专注），直接复用 t-1 预判登记 `recommend` 并秒出建议；若有实质变数，仅局部修正受影响选项，并并行续挂下一轮监听。
   - **自动退出战斗监听并切回待机**：收到 `PL_ENDED` → 告知玩家「战斗已结束，已切回常态待机检测」，并在后台挂回 `fvtt-pl watch --standby --no-popup`。收到 `PL_BATTLE_CHANGED`/`PL_TIMEOUT` → 重读状态决定是否重挂。
3. **战术简报 + 深度战术思考（对齐 `fvtt-combat-pc` 思路）+ 偏好驱动推荐并并行续挂下一轮监听**：
   - 推荐前先输出 2~3 行**战术简报**（基于 `PL BRIEF` 与 `BRIEF_DELTA`）：本轮大事（谁刚倒地/退场/新入场/新状态）、全队血量健康度（`ok/wounded/crit/down`）、可见存活敌人数（严守防超游，不猜敌方精确 HP）。
   - **禁止把风格简化成固定选项模板**：像 `fvtt-combat-pc` 一样评估完整动作经济与资源曲线：
     - **动作 + 附赠动作 + 移动 + 专注槽 + 反应预留**（例如是否留 `1环` 给 `Shield` / `Counterspell`；是否有额外攻击、瞬发/孪生超魔、职业资源）。
     - **升环施法（`input.spellLevel: N`）**：当 `PL PREFS` 为 `burst`（倾尽全力/宣泄资源）时，主动评估最高可用环位/升环收益（如 2环/3环 `Magic Missile` vs 1环）与高爆发模板法术（如 `Fireball`，标注 `executable:false` 并说明站位与误伤风险，让玩家决定是否手动放模板或用高环 `immediate` 方案）。
     - **玩家临时改变偏好或提出新要求时**：必须**重新规划并登记新推荐**，严禁直接凑合执行上一份旧推荐里的低环/保守选项。
   - 结合 `PL PREFS`（`conserve`/`balanced`/`burst`、`damage`/`heal_first`/`control`/`survive`、`avoid-friendly-fire` 及自由备注）给出 2~3 个选项利弊、资源/专注与推荐项，登记推荐 JSON：
     ```json
     {"summary":"地精在 5ft 内，我 HP 20/24","options":[
       {"id":"A","label":"长剑攻击地精","rationale":"省法术位","risk":"近身","executable":true,"ops":[{"actionId":"a2_slash","targetTokenIds":["<tokId>"],"input":{"attackRollMode":"normal"}}]},
       {"id":"B","label":"后撤 30ft","rationale":"自保","risk":"本回合不输出","executable":false,"manual":"手动移动 30ft"}
     ]}
     ```
   - 登记完推荐后，向玩家展示时**必须把「决策」放在最前面并用 Markdown 表格拉开层级**（禁止大段纯文本）：
     ```markdown
     ### 推荐决策（`r-xxxx`）
     | 选项 | 动作 / 目标 | 消耗 | 效果 / 风险 | 方式 |
     |---|---|---|---|---|
     | **A**（推荐） | 3环 Magic Missile → 绿鬼婆 | 3环位 | 5发必中 ~17.5，零误伤 | 一键执行 |
     | **B** | Fireball（20ft 模板） | 3环位 | AOE 上限高，需避开友军 | 手动放模板 |

     > **决策依据**：队友 1/1 健康 · 敌方 6 人存活（0 倒下） · 偏好 `burst / damage` · 剩余 `1环 2/4 | 2环 3/3 | 3环 1/2`
     ```
   - **可配置快捷行动弹窗面板（默认关闭）**：若玩家尚未表态，可询问一次「是否打开回合提醒里的快捷行动按钮面板？」并用 `fvtt-pl prefs set --action-panel true|false` 保存。当 `panel=on` 时，在登记推荐后调用 `notify-win.ps1` 并附加 `-RecId <r-...> -OptionsJsonB64 <base64([{id,label,sub,executable}])> -DurationMs 30000`；玩家点击按钮会输出 `PL_PANEL_SELECT rec=<id> option=<OPT>`（**该点击即视为当次明确确认**，随后直接 `fvtt-pl execute --rec-id <id> --option <OPT> --confirm`），关闭/超时则输出 `PL_PANEL_DISMISSED`/`PL_PANEL_TIMEOUT` 且绝不执行。
   - 同一轮工具调用中执行 `fvtt-pl recommend --json '<json>'`，并**立即在后台并行挂起** `fvtt-pl watch --battle-id <id> --skip-turn-key "<battleId>:<round>:<index>:<tokenId>"`（防玩家手动操作结束回合后漏听）。
   - 向玩家展示选项并明确提示「想执行哪个请回复『执行 A』（或直接点弹窗按钮），我不会自动行动」，结束本轮等待。
   - **一键执行边界**：仅 `execution=immediate` 且属于当前行动者的动作（`input` 仅支持 `attackRollMode`/`spellLevel`/`declaredRiders`/`selections`/`allocation`/`targetSpec`）；模板/`wait-for-human`、移动、反应、传奇/巢穴动作一律写 `executable:false` 手动项。
4. **玩家同意后执行**：用户回复「执行 A」→ `fvtt-pl execute --rec-id <r-...> --option A --confirm`。回读并汇报结果（非 GM 对敌方扣血可能由 Foundry/midi 留给 GM 结算，如实汇报即可，勿重试）。

## 4. 查看 / 修改角色卡

```powershell
fvtt-pl actor list
fvtt-pl actor show --actor <actorId|精确名> [--item "长剑"] [--field system.details.biography.value]
fvtt-pl actor set  --actor <id> --set "system.details.trait=谨慎冷静"        # 预演 DIFF（不写）
fvtt-pl actor set  --actor <id> --set "system.details.trait=谨慎冷静" --apply  # 确认后写入+回读+回执
```
场景未链接合成棋子用 `--token <tokenId>`（或传完整 `Scene.*.Token.*.Actor.*` UUID）；多字段用 `--patch-file patch.json`。回执在 `<stateDir>\pl\receipts\actor-*.json`。

## 5. 常见错误速查

| 报错 / 状态 | 处理 |
|---|---|
| `PL_MODE_NOT_ACTIVE` / `PL_REQUIRES_NON_GM` | 切 `fvtt-mode.ps1 -Mode pl`；严禁使用 GM 账号，换玩家账号登录 |
| `CDP_UNREACHABLE` / `FOUNDRY_LOGIN_REQUIRED` | 调 `fvtt-launch-chrome.ps1` 起 PL 专用调试 Chrome 并让玩家自行登录进 `/game` |
| `PL_FIELD_NOT_ALLOWED` | 触发写白名单拦截（禁止改 HP/AC/资源/装备数值），请玩家自行在 FVTT 角色表操作 |
| `PL_REC_INVALID` | 核对 `actionId` 属于 `--actions` 且 `exec=immediate`、目标在场景且未隐藏 |
| `PL_EXEC STALE / EXPIRED / CONSUMED` (exit 4) | 回合变化/过期/已用，重读 `fvtt-pl status` 重新推荐 |
| `PL_EXEC STOP-INDETERMINATE` (exit 5) | 结果不确定或部分 op 已生效：**严禁重放**，先 `fvtt-pl status` 核对并告知玩家 |
| `PL SET-UNVERIFIED` (exit 4) | 写入回读不一致，向玩家展示回执差异，勿假装成功 |

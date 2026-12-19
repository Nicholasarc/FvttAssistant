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
6. **默认不执行 + 禁重放**：必须看到方案并获玩家当次明确同意（「执行 A」）后才可 `--confirm`；执行委托外部 `arcanedesk-cli execute-turn --no-gm` 且硬锁定 `advance=false`（绝不自动过回合）。遇 `indeterminate`（exit 5）立刻停止并**禁止重放**。

## 2. `fvtt-pl` 命令速查

| 子命令 | 常用参数 | 作用 |
|---|---|---|
| `fvtt-pl status` | `[--actions] [--refresh-actions] [--full] [--json]` | 只读状态：身份、战斗回合、我方资源/法术位/`itemUses`/距离 `PL DIST`；`--actions` 缓存并列出我方可 `execute-turn` 动作（含 `exec=immediate/wait-for-human`） |
| `fvtt-pl actor` | `list` / `show (--actor <id\|名> \| --token <tid>) [--item ...] [--field ...]` / `set ... (--set k=v \| --patch-file <f>) [--apply]` | 查卡任意字段；改卡仅限白名单叙事文本，默认 `PL SET-DRYRUN` 预演，确认后 `--apply` 回读落回执 |
| `fvtt-pl watch` | `[--battle-id <id>] [--skip-turn-key <k>] [--skip-on-deck-key <k>] [--high-density] [--no-on-deck] [--no-popup] [--timeout 3600]` | 单 WebSocket 直连 CDP + `Hooks.on` 毫秒级事件唤醒（45s 心跳自清理，3+ 人团战前一位行动弹 `PL_ON_DECK` + 右下角桌面提醒卡） |
| `fvtt-pl recommend` | `(--json '<json>' \| --file <p>) [--ttl 900] [--refresh-actions]` | 校验当前自己回合、`immediate` 动作与可见目标，落 `<stateDir>\pl\recommendations\r-*.json`（不执行） |
| `fvtt-pl execute` | `--rec-id <r-...> --option <A> [--confirm \| --dry-run]` | 无 `--confirm` 只预检（exit 3）；`--confirm` 复核回合后逐 op 委托 `execute-turn --no-gm`（`advance=false`）并回读落回执 |

- **退出码（`execute`）**：`0` 完成/DRYRUN；`3` `NEEDS_CONFIRM`；`4` `STALE`/`EXPIRED`/`CONSUMED`/`MANUAL`；`5` `STOP-INDETERMINATE`（**禁止重放**）；`1` `REJECTED`/错误。
- **专用 PL 浏览器**：若 CDP 端口未开，调 `fvtt-onboarding\scripts\fvtt-launch-chrome.ps1` 启动独立 `chrome-profile-pl` 调试窗口，由玩家自行用玩家账号登录（不索要密码、不替登录）。

## 3. 战斗循环（监听 → 推荐 → 确认 → 执行）

1. **读状态**：`fvtt-pl status --actions`（若不是我的回合，直接挂后台 `fvtt-pl watch --battle-id <id>`）。
2. **后台监听与 `PL_ON_DECK`**：
   - `watch` 收到 `PL_ON_DECK`（3+ 人团战前一位正在行动）→ 提醒玩家准备出手，并立刻续挂 `fvtt-pl watch --battle-id <id> --skip-on-deck-key <onDeckKey> --high-density`。
   - 收到 `PL_MY_TURN`（默认已附带实时状态、距离与动作表，**无需再单独跑一轮 `status`**）→ 直接在一轮内登记推荐并并行续挂下一轮监听；收到 `PL_ENDED`/`PL_BATTLE_CHANGED`/`PL_TIMEOUT` → 重读状态决定是否重挂。
3. **出推荐并立刻并行续挂下一轮监听**：
   - 简要分析 3~5 句（局势变化、2~3 个选项利弊/资源/专注、推荐项），登记推荐 JSON：
     ```json
     {"summary":"地精在 5ft 内，我 HP 20/24","options":[
       {"id":"A","label":"长剑攻击地精","rationale":"省法术位","risk":"近身","executable":true,"ops":[{"actionId":"a2_slash","targetTokenIds":["<tokId>"],"input":{"attackRollMode":"normal"}}]},
       {"id":"B","label":"后撤 30ft","rationale":"自保","risk":"本回合不输出","executable":false,"manual":"手动移动 30ft"}
     ]}
     ```
   - 同一轮工具调用中执行 `fvtt-pl recommend --json '<json>'`，并**立即在后台并行挂起** `fvtt-pl watch --battle-id <id> --skip-turn-key "<battleId>:<round>:<index>:<tokenId>"`（防玩家手动操作结束回合后漏听）。
   - 向玩家展示选项并明确提示「想执行哪个请回复『执行 A』，我不会自动行动」，结束本轮等待。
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

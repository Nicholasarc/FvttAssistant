---
name: fvtt-dm
description: FVTT Assistant DM/副 DM 模式：通过 fvtt-dm CLI 完成备团布场、Plutonium 导怪、遭遇预算、战斗代操、动作经济账本、移动测距、模板 AoE、ActiveEffect 与规则速查。
---

# FVTT Assistant · DM / 副 DM 模式

> 入口 CLI：`fvtt-dm`（等价于 `fvtt dm`）。所有子命令均支持 `fvtt-dm <subcommand> --help` 自发现参数，勿凭记忆猜参数名。
> 前置：确保已 `fvtt mode dm` 且调试 Chrome 以 **GM 账号**登录（PL 模式会自动硬拒 `PL_MODE_BLOCKED`）。

## 1. 安全与防呆红线

1. **写前确认（支持战斗托管分级）与写后回读**：
   - 默认模式（备团/布场/单步修改）：修改 Foundry 世界（布怪、删 Token、建日志、改血/状态、挂 Effect、导怪、战斗执行）前先展示简明计划取得当次确认。
   - 战斗托管模式：若用户在开打前或本轮明确授权“本轮全权代操 / 自动推进”，可直接连续执行并按需合并同回合批处理（`fvtt-dm run`），仅在 **0HP 玩家（死亡豁免）、高耗稀缺资源决策、非反应类异常弹窗或无法判定状态的 `indeterminate`（退出码 5）** 时暂停汇报。
   - **反应与豁免弹窗分工**：PL 模式下反应/豁免弹窗始终留给玩家本人在画面点击；DM 模式下若已明确授权 AI 代操该角色，遇到 Midi-QOL 弹出的反应/豁免窗时，由 AI 自行结合战况决策，直接用 `fvtt-dm dialog list` / `fvtt-dm dialog click` 点掉原生按钮交回 Midi-QOL 结算（严禁重放已触发的原动作）。
   - 不确定的结果（`indeterminate` / 退出码 5）**严禁重放**，先只读回读对账。
2. **备团默认不动实战**：非战斗态布场/备团时，未获明确要求不得开战、不掷先攻、不改玩家角色卡或已有玩家 Token。
3. **自动化收束到 Midi-QOL / DAE 与世界配置**：战斗命中/伤害/重击/豁免/AoE 目标筛选优先交由 Foundry 物品/法术配置 + Midi-QOL / DAE 自动结算，不在 CLI 侧强行绕过或重算规则。`inputContract.execution == "wait-for-human"` 的 placed-template 动作禁止塞进 `run` / `action`，改用 `fvtt-dm template`（自动 `bringToFront` + Midi-QOL 结算）；仅在世界未配自动化时再用 `fvtt-dm aoe` / `manual` 兜底。
4. **优劣势优先用 ActiveEffect / DAE**：能用 ActiveEffect / DAE 表达的增益/减益/光环（如 1Attack 优势/劣势、光环），优先用 `fvtt-dm effect create --template ...` 交由 Midi-QOL 自动结算与抵销，不手改掷骰。
5. **上下文控制与紧凑侦查**：战中回读优先用 `fvtt-dm state --brief`（单 WS 返回当前行动者资源/uses/经济、存活单位 HP/状态/Effect/距离与最近掷骰）；单回合内无分支的连续动作合并到一次 `fvtt-dm run`；备团筛查用 `--min-cr`/`--max-cr`/`--ascii`，严禁把整本怪物/整页规则原文灌进对话。

## 2. 核心命令速查（`fvtt-dm <subcommand> --help`）

### 备团 / 场景 / 布场（非战斗态可用）
- `scene`：`show [--ascii]` / `list` / `capture --out <png>` / `grid-preview <src> <out>`
- `encounter`：`budget`（2024 DMG XP 预算与队伍/怪群平衡校验，支持纯离线或直连读世界）
- `plutonium`：`candidates` / `statblock` / `import [--dry-run]`（5e.tools 怪物筛查、简卡与去重导入）
- `token`：`list` / `spawn [--dry-run]` / `update` / `remove` / `validate`（强绑 `actorId`、防重叠/越界/穿墙检查）
- `journal`：`list` / `create` / `update` / `delete`（仅 GM 可见日志）
- `actors`：紧凑角色/怪物目录与精简战力卡（编辑/建卡/物品/头像/汉化统一走 `fvtt actor`，见 `fvtt-actor`）

### 战斗只读 / 会话 / 监听
- `state`：战况快照与测距（战中推荐 `--brief` 单 WS 紧凑侦查：按先攻排序含 `(col,row)` 坐标、当前行动者资源/uses/经济、存活单位 HP/状态/Effect/距与最近掷骰；另有 `--quick` / `--all-distances` / `--full` / `--list-actions`）
- `actions` / `uses`：查询战斗动作 ID、`itemId` + `activityId` 与 `inputContract`
- `session`：`audit`（战前体检）/ `snapshot` / `options` / `start` / `watch` / `collect` / `stop` / `finish` / `report` / `reset`
- `watch`：Hooks.on 事件驱动监听（回合唤醒 / 反应触发窗口 / `--standby` / 断连自动重连）

### 战斗执行 / 账本 / 兜底 / 效果 / 规则
- `ledger`：`show` / `init` / `spend` / `record` / `override` / `sync` / `journal` / `reconcile`（动作经济账本与本地镜像）
- `move`：格路径移动、困难地形速度预算、借机攻击（OA）候选（`--disengage` / `--force` / `--dry-run`）
- `action`：单动作执行（支持轮外 `reaction`/`legendary`/`mythic`/`lair`、`--record-only`、返回 `d20/hit/crit/dmg/diff`、自动扣账与同步 defeated；默认打印单行账本余量，完整表用 `--full-ledger`）
- `dialog`：`list` / `click (--button <名> | --index <n>) [--option <名>]`（查看并点击 Foundry / Midi-QOL 原生反应/豁免弹窗按钮；仅 DM 授权代操时由 AI 自主决策调用）
- `run`：回合批处理执行器（单 WS 复用前置 Guard / `move` / `disengage` / 多连击逐击回显 / 同步 defeated / 账本入账 / 推进回合；`plan.json` 完整 schema 见 `fvtt-dm run --help`，结构为 `{"battleId","steps":[{"tokenId","round","advance","ops":[{"move":[px,py]}|{"actionId","targetTokenIds","cost"}|{"actions":[...]}]}]}`）
- `next-turn`：推进至下一回合（默认前置 Guard 防弹窗与 0HP 玩家误推；支持 `--expect-token` / `--expect-round` / `--dry-run` / `--json`）
- `template` / `aoe`：模板法术自动结算 / 手动多目标豁免结算兜底
- `manual`：手动结算模板（`damage` / `heal` / `temp` / `set-hp` / `consume` / `condition` / `deathsave` / `chat`）
- `effect`：`templates` / `list` / `show` / `create [--template <name> | --file <json>] [--dry-run]` / `delete`（含 DAE 键校验）
- `rules`：5E 不全书速查（HTTP 服务 / `--content <index>` / `--local` 离线 `data.js`）

## 3. 按需阅读的参考文档（`references/`）

- 代操玩家模板（character）的额外规范（准备法术、升环、专注、0 HP 暂停）：`references/combat-pc.md`
- ActiveEffect / DAE / midi-qol flags / ActiveAuras 机制细则：`references/effect-systems.md`
- 2024 DMG 遭遇 XP 预算表与难度口径：`references/2024-dmg-encounter-budget.md`
- Plutonium 5e.tools 程序化导入细节与排障：`references/plutonium-import.md`
- dnd5e 中文化（Babele / 译名一致性）注意事项：`references/dnd5e-locale.md`

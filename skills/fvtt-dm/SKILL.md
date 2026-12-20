---
name: fvtt-dm
description: FVTT Assistant DM/副 DM 模式：通过 fvtt-dm CLI 完成备团布场、Plutonium 导怪、遭遇预算、战斗代操、动作经济账本、移动测距、模板 AoE、ActiveEffect 与规则速查。
---

# FVTT Assistant · DM / 副 DM 模式

> 入口 CLI：`fvtt-dm`（等价于 `fvtt dm`）。所有子命令均支持 `fvtt-dm <subcommand> --help` 自发现参数，勿凭记忆猜参数名。
> 前置：确保已 `fvtt mode dm` 且调试 Chrome 以 **GM 账号**登录（PL 模式会自动硬拒 `PL_MODE_BLOCKED`）。

## 1. 安全与防呆红线

1. **写前确认，写后回读**：任何修改 Foundry 世界（布怪、删 Token、建日志、改血/状态、挂 Effect、导怪、战斗执行）前先展示简明计划取得当次确认；不确定的结果（`indeterminate` / 退出码 5）**严禁重放**，先只读回读对账。
2. **备团默认不动实战**：非战斗态布场/备团时，未获明确要求不得开战、不掷先攻、不改玩家角色卡或已有玩家 Token。
3. **模板法术走专用链**：`inputContract.execution == "wait-for-human"` 的 placed-template 动作禁止塞进 `run` / `action`，改用 `fvtt-dm template`（自动 `bringToFront` + midi-qol 结算）或 `fvtt-dm aoe` 手动兜底。
4. **优劣势优先用 Effect**：能用 ActiveEffect / DAE 表达的增益/减益/光环，优先用 `fvtt-dm effect create --template ...` 交由 midi-qol 自动结算，不手改掷骰。
5. **上下文控制**：优先用 CLI 的紧凑输出与过滤参数（如 `--quick`、`--min-cr`/`--max-cr`、`--ascii`），严禁把整本怪物/整页规则原文灌进对话。

## 2. 核心命令速查（`fvtt-dm <subcommand> --help`）

### 备团 / 场景 / 布场（非战斗态可用）
- `scene`：`show [--ascii]` / `list` / `capture --out <png>` / `grid-preview <src> <out>`
- `encounter`：`budget`（2024 DMG XP 预算与队伍/怪群平衡校验，支持纯离线或直连读世界）
- `plutonium`：`candidates` / `statblock` / `import [--dry-run]`（5e.tools 怪物筛查、简卡与去重导入）
- `token`：`list` / `spawn [--dry-run]` / `update` / `remove` / `validate`（强绑 `actorId`、防重叠/越界/穿墙检查）
- `journal`：`list` / `create` / `update` / `delete`（仅 GM 可见日志）
- `actors`：紧凑角色/怪物目录与精简战力卡（编辑/建卡/物品/头像/汉化统一走 `fvtt actor`，见 `fvtt-actor`）

### 战斗只读 / 会话 / 监听
- `state`：战况快照与测距（默认只测当前行动者到存活目标；`--quick` / `--all-distances` / `--full`）
- `actions` / `uses`：查询战斗动作 ID、`itemId` + `activityId` 与 `inputContract`
- `session`：`audit`（战前体检）/ `snapshot` / `options` / `start` / `watch` / `collect` / `stop` / `finish` / `report` / `reset`
- `watch`：Hooks.on 事件驱动监听（回合唤醒 / 反应触发窗口 / `--standby` / 断连自动重连）

### 战斗执行 / 账本 / 兜底 / 效果 / 规则
- `ledger`：`show` / `init` / `spend` / `record` / `override` / `sync` / `journal` / `reconcile`（动作经济账本与本地镜像）
- `move`：格路径移动、困难地形速度预算、借机攻击（OA）候选（`--disengage` / `--force` / `--dry-run`）
- `action`：单动作执行（支持轮外 `reaction`/`legendary`/`mythic`/`lair`、`--record-only`、自动扣账与同步 defeated）
- `run`：回合批处理执行器（单 WS 复用前置 Guard / `move` / `disengage` / 攻击 / 账本入账 / 推进回合）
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

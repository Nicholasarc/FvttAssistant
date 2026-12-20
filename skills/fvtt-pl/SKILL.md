---
name: fvtt-pl
description: FVTT Assistant PL（玩家）模式：通过 fvtt-pl CLI 提供严格防超游、非 GM 隔离的战况读取、事件监听提醒、行动偏好、战术推荐与确认后一键执行。
---

# FVTT Assistant · PL（玩家）模式

> 入口 CLI：`fvtt-pl`（等价于 `fvtt pl`）。所有子命令均支持 `fvtt-pl <subcommand> --help` 自发现参数。
> 若玩家需要查看/修改自己角色卡的叙事文本、裁切圆环头像或离线汉化人物卡，使用共享命令组 `fvtt actor`（详见 `fvtt-actor`）。

## 1. 不可逾越的红线

1. **强制 PL 隔离 + 非 GM 账号**：必须先 `fvtt mode pl`，且专用调试 Chrome（`chrome-profile-pl`）必须登录**玩家（非 GM）账号**；遇到 GM 账号立刻拒绝（`PL_REQUIRES_NON_GM`）。
2. **严禁 `debug-eval` 与越权探测**：`fvtt-pl` 绝不提供 `debug-eval`；PL 模式下禁止调用任何 `fvtt-dm` 命令或手写脚本探测敌方隐藏属性、未公开 HP/AC、隐藏 Token 或 GM 日志。
3. **写操作双保险**：
   - 战斗执行必须先 `recommend` 登记，向玩家展示方案并拿到**当次明确口头/文字同意**后，才允许 `execute --confirm`；
   - `execute` 硬锁定 `advance=false`（绝不替玩家自动过回合）；
   - 遇到 `indeterminate`（退出码 5）**禁止重放**，先 `fvtt-pl status` 回读核对。
4. **模板/人工确认法术不代操**：`wait-for-human` 动作禁止放进 `executable: true` 的自动执行方案，用 `fvtt-pl cast-prompt` 仅弹出 Foundry 原生施法框，由玩家亲自放模板与掷骰。

## 2. 标准跑团工作流（`fvtt-pl <subcommand> --help`）

1. **读状态与可见情报**：
   - `fvtt-pl status [--actions] [--full]`：只读己方资源、已准备法术、实测距离、脱敏后的敌方血量外观（绝不泄精确 HP/AC）与行动偏好。
2. **配置玩家行动风格偏好**：
   - `fvtt-pl prefs show | set ... | reset`（影响战术推荐倾向）。
3. **挂起跨轮监听与提醒**：
   - `fvtt-pl watch [--standby] [--skip-turn-key ...] [--skip-on-deck-key ...]`：Hooks.on 事件驱动，前一位行动时触发 `PL_ON_DECK` 预取简报，轮到玩家时唤醒并弹右下角提醒。
4. **出战术建议（只登记，不执行）**：
   - `fvtt-pl recommend --json ... | --file ...`：校验目标可见性、法术位/动作合法性与 `wait-for-human` 拦截，生成 `rec-id`。
5. **玩家确认后执行**：
   - `fvtt-pl execute --rec-id <r-xxxx> --option <A> --dry-run`（可选预演）
   - `fvtt-pl execute --rec-id <r-xxxx> --option <A> --confirm`（仅在玩家明确同意后调用）
   - 需玩家手动放模板时：`fvtt-pl cast-prompt --actor <id> --item <name>`

## 3. 角色卡与离线工具

- 修改自己角色卡的传记/外貌/性格/物品描述（严守叙事白名单，禁改 HP/AC/属性/法术位/金钱/数量）→ `fvtt actor set`（或 `fvtt-pl actor set`，详见 `fvtt-actor`）。
- 裁切 512×512 圆环 Token 头像 / 离线汉化导出的 `fvtt-Actor-*.json` → `fvtt actor make-token` / `fvtt translate`（详见 `fvtt-actor`）。

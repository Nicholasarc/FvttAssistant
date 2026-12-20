---
name: fvtt-pl
description: FVTT Assistant PL（玩家）模式：通过 fvtt-pl CLI 提供严格防超游、非 GM 隔离的战况读取、事件监听提醒、行动偏好、战术推荐与确认后一键执行。
---

# FVTT Assistant · PL（玩家）模式

> 入口 CLI：`fvtt-pl`（等价于 `fvtt pl`）。所有子命令均支持 `fvtt-pl <subcommand> --help` 自发现参数。
> 若玩家需要查看/维护自己角色卡的数值、准备法术、从合集导入法术/物品、修改叙事文本、裁切圆环头像或离线汉化人物卡，使用共享命令组 `fvtt actor`（详见 `fvtt-actor`）。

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
   - `fvtt-pl watch [--token <id[,id...]>] [--actor <id[,id...]>] [--standby] [--skip-turn-key ...] [--skip-on-deck-key ...]`：Hooks.on 事件驱动，前一位行动时触发 `PL_ON_DECK` 预取简报，轮到玩家时唤醒并弹右下角提醒。多角色玩家可传 `--token` 或 `--actor`（逗号分隔）仅监听指定角色，无需在非目标角色回合手动 `--skip-turn-key`。
4. **出战术建议（只登记，不执行）**：
   - `fvtt-pl recommend --json ... | --file ...`：校验目标可见性、法术位/动作合法性与 `wait-for-human` 拦截，生成 `rec-id`。
5. **玩家确认后执行**：
   - `fvtt-pl execute --rec-id <r-xxxx> --option <A> --dry-run`（可选预演）
   - `fvtt-pl execute --rec-id <r-xxxx> --option <A> --confirm`（仅在玩家明确同意后调用）
   - 需玩家手动放模板时：`fvtt-pl cast-prompt --actor <id> --item <name>`

## 3. 回合内快路径纪律（`PL_ON_DECK` 预拟 + `PL_MY_TURN` 轻量 diff）

- **多角色玩家**：用 `--token` / `--actor` 过滤目标角色，并**保留原生桌面弹窗、页内提示与 `on_deck`**（不要为了屏蔽其他己方角色而加 `--no-popup --no-toast --no-on-deck`）。
- **t-1 回合（`PL_ON_DECK`）预拟草案**：
  1. `watch` 在上一位行动时已复用同一条 CDP 连接带回实时状态、`PL BRIEF` 简报和缓存动作表，并输出 `onDeckKey=<key>`。
  2. **立刻**用 `fvtt-pl watch --skip-on-deck-key <key>`（保留 `--token`/`--actor`）重挂监听，避免错过紧接着的 `PL_MY_TURN`。
  3. 趁上一位行动的窗口拟好 A/B/C 草案并确认动作可用（**不要**提前调 `recommend`，非本人回合会被拒）；涉移动的选项标明需玩家手动拖棋子。
- **t 回合（`PL_MY_TURN`）只做 diff + 发消息前零阻塞**：
  1. 读到 `watch` 输出后只核对 4 项：**自己 HP/倒地、专注、自身/目标位置与距离、主目标是否存活**。
  2. **第一动作就是直接给玩家发消息**（没大变化直接发原草案；有大变化如倒地/目标死亡，用短话修正后立刻叫人）。**严禁**在发消息前串行写 JSON、调 `recommend`、翻源码、调 `--refresh-actions` / `--full` 或重挂 `watch`。
- **遭遇敌我确认（防误伤友军）**：Foundry 中很多友军 NPC 或 `DM` 工具 token 默认仍为 `disposition=-1 (hostile)`，**不可盲信 `foes_*` / `side=hostile`**。检测到新遭遇（`PL_BATTLE_STARTED` 或开战 R1 初期）时，若场景里存在 `side=hostile` 或 `neutral` 的**具名 NPC / 可疑 token**，结合跑团上下文列出名单向玩家**一句话确认是否存在友军 NPC**；玩家确认前不把未确认的具名 NPC 算作敌方，也不主动推荐攻击它们（确认后整场战斗沿用）。
- **发消息之后**：重挂下一轮 `watch`（带 `--token/--actor` 或 `--skip-turn-key`）。
- **玩家拍板之后**：玩家回「执行 A」→ 只针对选中选项跑一次 `fvtt-pl recommend` → `fvtt-pl execute --confirm`（若玩家要手动放模板则改用 `cast-prompt`）。

## 4. 角色卡与离线工具

- 维护自己拥有（`isOwner`）角色卡的属性/HP/法术位/准备法术/叙事文本，或从玩家可见 Item 合集导入法术与物品（默认预演 DIFF + 确认后 `--apply` + 自动备份与回执，硬拒权限/系统元数据与非拥有卡）→ `fvtt actor set` / `fvtt actor item`（等价于 `fvtt-pl actor set / item`，详见 `fvtt-actor`）。
- 裁切 512×512 圆环 Token 头像 / 离线汉化导出的 `fvtt-Actor-*.json` → `fvtt actor make-token` / `fvtt translate`（详见 `fvtt-actor`）。
- 玩家常驻看屏（非 Agent 一次性唤醒）：可用 `fvtt-pl bind` 持久化绑定主角/伙伴并自动生成预烘焙能力画像（`<key>.profile.json`，按 D&D 2024 官方动作经济分类展示攻击/动作/附赠/反应/特殊/可用法术与恢复周期；自动剔除无可用环位的高环法术，保留戏法与 `innate`/`atwill`；可用 `bind playbook` 写入可复用策略备注，`bind refresh` 在升级/换法术后刷新），再运行 `fvtt-pl assist`（页内折叠面板 + 连续监听 + 战后 JSONL/TXT 复盘，`fvtt-pl report --file ...` 重建）。常规回合优先看画像目录，拿不准射程/豁免/触发细节时再按需 `fvtt actor show` 查单条详情（不硬禁读全卡）。绑定仅影响 `assist`；请勿与 `watch` 并行运行。

# PL 模式（玩家辅助）— FVTT Assistant

PL 是给**玩家**用的**严格防超游、非 GM 隔离且支持本人角色卡自然语言自动化维护**的适度辅助（设计远景见 [PHILOSOPHY.md](PHILOSOPHY.md)：降低操作与系统理解负担，不做玩家导师、不做竞技化统计或标准化战斗评分）：因为 Foundry VTT 客户端默认会把场景里未授权怪物的数据（甚至 `permission=0` 的精确 HP/AC/技能和 `hidden=true` 伏兵）同步到浏览器内存，所以**绝不能依赖 Foundry 自身把关防超游**——必须由本套件在工具层面强制封堵越权读取与 DM 命令；而在玩家**自己拥有（`isOwner`）的角色卡**范围内，允许玩家经预演确认后用自然语言维护数值、准备法术与从可见 Item 合集导入法术/特性（桌边信任归玩家与 DM，防误操作靠预演 DIFF、当次确认、回读校验与自动备份）。

> **v1.0.0+ 架构说明**：全套件已 100% 统一为**零第三方运行时依赖、零外部 CLI 依赖**的原生 CDP Node 24/TS CLI（`fvtt` / `fvtt-dm` / `fvtt-pl` / `fvtt actor` / `fvtt translate`）；顶层 Skill 收束为 4 个精简路由技能（PL 战斗对应 **`fvtt-pl`**，角色卡叙事编辑与头像/汉化归入公用 **`fvtt-actor`**），全部战斗与世界操作均由内置原生 CDP 引擎执行。

## 身份与隔离：每次启动先问，默认 DM

每次新会话开始（或开始用 FVTT 辅助前），助手会先问：

> 这次您是 **DM（默认）** 还是 **PL（玩家）**？

- 直接回车/不回答/说「默认」→ **DM**（走 `fvtt-onboarding` / `fvtt-dm` 的 GM 流程）。
- 答 PL → 运行顶层命令 `fvtt mode pl`（或在交互终端直接运行 `fvtt mode` 菜单选择），写 `"mode":"pl"`，并按本文件 / `fvtt-pl` 走。
- **严格隔离**：`mode=pl` 时所有 `fvtt-dm` 命令与 GM 专属角色操作直接硬拒绝（`PL_MODE_BLOCKED`）；`fvtt-pl` 强制要求 `mode=pl` 且**强制非 GM 账号**（`PL_REQUIRES_NON_GM`），且 CLI 层面**彻底不暴露 `debug-eval`**。

## 能做什么

1. **自然语言维护自己的角色卡与法术/物品（仅限 `isOwner`）**：
   - 只读可查看自己拥有（`isOwner`）角色卡的任意字段；
   - **本人角色卡写与物品 CRUD**（CLI + 页面 JS 双重作用域守卫）：允许在**自己拥有（`isOwner`）**的角色卡上通过 `fvtt actor set` / `fvtt actor item` 修改属性/HP/法术位/准备法术/叙事文本，并从**玩家可见的 `Item` 合集**导入法术、特性与装备；**严禁触碰非本人拥有的 Actor、隐藏合集、权限与系统元数据（`ownership`/`permission`/`_id`/`folder`/`_stats` 直接抛 `PL_FIELD_NOT_ALLOWED`）**。每次写入默认预演 DIFF、确认后才 `--apply`，删除自动落盘 `toObject()` 备份，写完回读并落回执。
2. **防超游战斗辅助（默认只推荐，不自动打；持续跨轮监听）**：
   - ① **严格防超游读取**：彻底过滤 GM 隐藏棋子（`hidden=true`）；对未获 `OBSERVER/OWNER` 权限的敌方/NPC 绝不读取精确 HP/AC/技能，仅看画布可见位置、距离、状态图标及公开血条百分比（`displayBars=30/50` 时）。
   - ② **事件驱动持续跨轮监听**：单 WebSocket 复用 + Foundry 原生 `Hooks.on('updateCombat'/'deleteCombat'/'createCombat')` 毫秒级唤醒，3+ 人团战前一位行动时弹出 `PL_ON_DECK` 与右下角现代提醒卡；每次在你的回合给完推荐后并行挂起 `--skip-turn-key` 监听下一轮。
   - ③ **可选一键执行**：你在对话里回一句「执行 A」，助手才调用原生 CDP 战斗引擎（`fvtt-pl execute --confirm`，硬锁 `advance=false`）按顺序执行预排动作，绝不自动过回合。

## 快速用法（`fvtt-pl` & `fvtt actor` 原生 CLI）

安装（`install.ps1`）后可直接在任意终端使用 `fvtt` / `fvtt-pl`（若未写入 PATH 垫片，可用 `node <cli目录>\bin\fvtt-pl.ts` 替代）：

```powershell
# 0. 切换身份 / 配置行动风格偏好（资源策略、战术优先级、是否启用快捷行动面板）
fvtt mode pl
fvtt-pl prefs show
fvtt-pl prefs set --resource balanced --priority control --avoid-friendly-fire on --action-panel off
fvtt-pl prefs reset

# 1. 我是谁 / 我的卡 / 我的回合 / 资源 / 防超游战术简报 / 可一键执行动作
fvtt-pl status
fvtt-pl status --actions
fvtt-pl status --full

# 2. 查/改角色卡（仅白名单叙事文本；默认预演，确认后加 --apply；未链接合成棋子用 --token）
fvtt-pl actor list
fvtt-pl actor show --actor <actorId|精确名> --field system.details.biography.value
fvtt-pl actor set  --actor <id> --set "system.details.trait=谨慎冷静"
fvtt-pl actor set  --actor <id> --set "system.details.trait=谨慎冷静" --apply
fvtt-pl actor set  --actor <id> --patch-file patch.json --apply

# 3. 仅弹出 Foundry 原生施法/物品确认框（不代放模板、不代掷骰子）
fvtt-pl cast-prompt --item "Fireball"

# 4. 挂后台事件驱动监听（常态待机、t-1 预判、倒序回退保护、30s 桌面提醒卡）
fvtt-pl watch --standby
fvtt-pl watch --battle-id <id> --timeout 3600 --popup-ms 30000
fvtt-pl watch --battle-id <id> --skip-turn-key "<battleId>:<round>:<index>:<tokenId>" --last-round <r> --last-turn <t>

# 5. 轮到我了：登记推荐（Windows 推荐 --file）→ 给用户看 → 用户说「执行 A」→ 确认执行
fvtt-pl recommend --file rec.json
fvtt-pl execute --rec-id <r-...> --option A --confirm
```

## 一键执行边界

- **PL 施法红线（协同而非代打）**：即使通过快捷指令或弹窗按钮触发，**凡涉及施法，助手最多只弹出施法确认/提示**；**放置测量模板、选择升环/超魔、投掷命中/伤害/豁免数值一律由玩家在 Foundry 内亲自操作，助手不代为结算**。
- **可一键**：当前行动者自己的 `execution=immediate` 非施法类动作（或经玩家明确要求仅辅助触发时），可带目标与受支持 `input`；顺序执行多 op，中途失败即停。
- **只能手动**：施法模板/AoE 放置（`wait-for-human`）、法术升环/超魔选择、骰值投掷、移动、反应/传奇/巢穴动作、`Disengage`、需要额外交互弹窗的活动。
- **权限现实**：非 GM 会话对不属于自己的目标扣血/改状态可能被服务器拒绝或由 midi 留给 GM 结算；工具会如实回读并汇报，不因此重试。

## 常见错误速查

| 现象 | 含义 / 处理 |
|---|---|
| `PL_MODE_NOT_ACTIVE` / `PL_REQUIRES_NON_GM` | 需先切 `mode=pl` 并使用非 GM 玩家账号登录 |
| `PL_DEBUG_EVAL_FORBIDDEN` | PL CLI 严禁暴露任意 JS 执行 |
| `PL_FIELD_NOT_ALLOWED` | 试图修改受保护的权限或系统元数据路径（`ownership`/`permission`/`_id`/`folder`/`_stats` 等） |
| `CDP_UNREACHABLE` / `FOUNDRY_LOGIN_REQUIRED` | 调试端口未开或停在 `/join`；运行 `fvtt launch` 起 PL 专用窗口（默认 `9334` + `chrome-profile-pl`）并自行登录 |
| `PL_EXEC STALE` / `EXPIRED` / `CONSUMED`（exit 4） | 回合变化 / 过期 / 已消费；重读 `fvtt-pl status` 重新推荐 |
| `PL_EXEC STOP-INDETERMINATE`（exit 5） | 执行结果不确定或部分 op 已生效：**禁止重放**，先重读状态核对 |
| `PL_EXEC NEEDS_CONFIRM`（exit 3） | 尚未带 `--confirm`；取得玩家当次同意后再带 `--confirm` |

## 文件

- 统一 CLI（PL 侧）：`cli\bin\fvtt-pl.ts`、`cli\bin\fvtt.ts`、`cli\src\core\*`、`cli\src\pl\*`
- 技能总纲与参考：`skills\fvtt-pl\SKILL.md`、`skills\fvtt-actor\SKILL.md`
- 身份切换与接入：`fvtt mode` / `fvtt onboard` / `fvtt launch` / `fvtt check`（见 `cli\src\core\*`）
- 本地状态：`<stateDir>\pl\recommendations\`、`<stateDir>\pl\receipts\`、`<stateDir>\pl\assist\`

## 绑定、持续辅助与战后复盘

- `fvtt-pl bind --actor "主角名" [--companion "伙伴名" ...]`：按 `(origin, world, user)` 隔离保存本机出战角色名单，并自动提取预烘焙能力画像 `<key>.profile.json`（法术位/契约位、带次数资源与恢复周期、Action/Bonus/Reaction 清单、专注项、角色卡指纹）。`bind list` 查看摘要与是否过期，`bind refresh` 刷新画像，`bind playbook --strategy ... --resource-priority ... --reactions ... --notes ...` 维护可选策略备注（重绑/刷新时保留备注），`bind clear` 清除绑定。绑定仅影响 `assist`，不改变 `watch`/`status`/`execute` 的既有范围。
- `fvtt-pl assist [--no-panel] [--no-popup] [--timeout <秒>] [--interval-ms 2000]`：持续监听整场战斗并显示页内可折叠状态面板（纯 `textContent`、不写入世界、不自动行动），支持跳过 `defeated` 单位的 `on_deck` 预备提醒与桌面弹窗。退出或战斗结束后自动生成 `.jsonl` 与 `.txt` 复盘（**请勿与 `watch` 并行运行**）。
- `fvtt-pl report --file "事件.jsonl"`：从本地事件文件重建复盘报告；仅汇报已采样状态、提醒与 `gap` 缺口，不推算未核实的命中、伤害归属或行动效率。损坏/截断行会跳过并记入缺口。

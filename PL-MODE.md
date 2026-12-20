# PL 模式（玩家辅助）— FVTT Assistant

PL 是给**玩家**用的**严格受限、防越权且防超游**的适度辅助：因为 Foundry VTT 客户端默认会把场景里未授权怪物的数据（甚至 `permission=0` 的精确 HP/AC/技能和 `hidden=true` 伏兵）同步到浏览器内存，且允许玩家修改自己角色卡的任意数值，所以**绝不能依赖 Foundry 自身权限把关**——必须由本套件在工具层面强制封堵越权读写。

> **v0.5.0 架构升级**：新增统一 Node/TS 薄 CLI `fvtt-pl`（基于 Node.js 24 原生直连 CDP，消除 `pwsh` 与 `debug-eval` 子进程冷启动、不暴露 `debug-eval`、单 WebSocket `Hooks.on` 监听与异步右下角提醒卡）；引擎执行仍委托外部依赖 `arcanedesk-cli`（不随本包再分发）。旧版 `skills\fvtt-pl-mode\scripts\fvtt-pl-*.ps1` 技能脚本继续保留兼容。

## 身份与隔离：每次启动先问，默认 DM

每次新会话开始（或开始用 FVTT 辅助前），助手会先问：

> 这次您是 **DM（默认）** 还是 **PL（玩家）**？

- 直接回车/不回答/说「默认」→ **DM**（走 `fvtt-onboarding` / `fvtt-arcanedesk-local` 的 GM 流程）。
- 答 PL → 运行顶层命令 `fvtt mode pl`（或在交互终端直接运行 `fvtt mode` 菜单选择；兼容脚本 `skills\fvtt-onboarding\scripts\fvtt-mode.ps1 -Mode pl`），写 `"mode":"pl"`，并按本文件/`fvtt-pl-mode` 走。
- **严格隔离**：`mode=pl` 时所有 GM / 副 DM 脚本（`deputy-common.ps1`）直接硬拒绝（`PL_MODE_BLOCKED`）；`fvtt-pl` 强制要求 `mode=pl` 且**强制非 GM 账号**（`PL_REQUIRES_NON_GM`），且 CLI 层面**彻底不暴露 `debug-eval`**。

## 能做什么

1. **查看自己的卡 / 修改白名单内的叙事文本**：
   - 只读可查看自己拥有（`isOwner`）角色卡的任意字段；
   - **写入严格白名单**（CLI + 页面 JS 双重拦截）：仅允许修改传记、外貌、性格/理念/羁绊/缺点、阵营等 16 个纯文本字段与物品描述（`system.description.value`），**严禁修改 HP/AC/属性/法术位/资源/金币/等级/状态/效果/装备数值**（直接抛 `PL_FIELD_NOT_ALLOWED`）。每次写入先预演 DIFF、确认后才 `--apply`，写完回读落回执。
2. **防超游战斗辅助（默认只推荐，不自动打；持续跨轮监听）**：
   - ① **严格防超游读取**：彻底过滤 GM 隐藏棋子（`hidden=true`）；对未获 `OBSERVER/OWNER` 权限的敌方/NPC 绝不读取精确 HP/AC/技能，仅看画布可见位置、距离、状态图标及公开血条百分比（`displayBars=30/50` 时）。
   - ② **事件驱动持续跨轮监听**：单 WebSocket 复用 + Foundry 原生 `Hooks.on('updateCombat'/'deleteCombat'/'createCombat')` 毫秒级唤醒，3+ 人团战前一位行动时弹出 `PL_ON_DECK` 与右下角现代提醒卡；每次在你的回合给完推荐后并行挂起 `--skip-turn-key` 监听下一轮。
   - ③ **可选一键执行**：你在对话里回一句「执行 A」，助手才委托外部 `arcanedesk-cli execute-turn --no-gm`（硬锁 `advance=false`）按顺序执行预排动作，绝不自动过回合。

## 快速用法（v0.6.0 `fvtt-pl` CLI）

安装（`install.ps1`）后可直接在任意终端使用 `fvtt-pl`（若未写入 PATH 垫片，可用 `node <skills>\fvtt-pl-mode\scripts\fvtt-pl.mjs` 替代）：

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

> 保留兼容：原有的 `skills\fvtt-pl-mode\scripts\fvtt-pl-*.ps1` 脚本全部保留在仓库与技能目录中，行为与 v0.4.4 一致。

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
| `PL_FIELD_NOT_ALLOWED` | 仅允许 16 个叙事/外貌文本字段及物品描述，禁止修改任何数值/资源/装备数值 |
| `CDP_UNREACHABLE` / `FOUNDRY_LOGIN_REQUIRED` | 调试端口未开或停在 `/join`；运行 `fvtt-launch-chrome.ps1` 起 PL 专用窗口并自行登录 |
| `PL_EXEC STALE` / `EXPIRED` / `CONSUMED`（exit 4） | 回合变化 / 过期 / 已消费；重读 `fvtt-pl status` 重新推荐 |
| `PL_EXEC STOP-INDETERMINATE`（exit 5） | 执行结果不确定或部分 op 已生效：**禁止重放**，先重读状态核对 |
| `PL_EXEC NEEDS_CONFIRM`（exit 3） | 尚未带 `--confirm`；取得玩家当次同意后再带 `--confirm` |

## 文件

- 统一 CLI（PL 侧）：`cli\bin\fvtt-pl.ts`、`cli\bin\fvtt.ts`、`cli\src\core\*`、`cli\src\pl\*`
- 技能总纲与兜底启动器：`skills\fvtt-pl-mode\SKILL.md`、`skills\fvtt-pl-mode\scripts\fvtt-pl.mjs`
- 保留兼容的 Skill PowerShell 脚本：`skills\fvtt-pl-mode\scripts\fvtt-pl-*.ps1`、`skills\fvtt-pl-mode\scripts\js\*.js`
- 身份记录：`skills\fvtt-onboarding\scripts\fvtt-mode.ps1`
- 本地状态：`<stateDir>\pl\recommendations\`、`<stateDir>\pl\receipts\`

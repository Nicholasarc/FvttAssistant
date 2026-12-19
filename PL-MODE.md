# PL 模式（玩家辅助）— FVTT Assistant

PL 是给**玩家**用的**严格受限、防越权且防超游**的适度辅助：因为 Foundry VTT 客户端默认会把场景里未授权怪物的数据（甚至 `permission=0` 的精确 HP/AC/技能和 `hidden=true` 伏兵）同步到浏览器内存，且允许玩家修改自己角色卡的任意数值，所以**绝不能依赖 Foundry 自身权限把关**——必须由本套件在脚本层面强制封堵越权读写。

## 身份与隔离：每次启动先问，默认 DM

每次新会话开始（或开始用 FVTT 辅助前），助手会先问：

> 这次您是 **DM（默认）** 还是 **PL（玩家）**？

- 直接回车/不回答/说「默认」→ **DM**（走 `fvtt-onboarding` / `fvtt-arcanedesk-local` 的 GM 流程）。
- 答 PL → 助手运行 `skills\fvtt-onboarding\scripts\fvtt-mode.ps1 -Mode pl`（写 `"mode":"pl"`），并按本文件/`fvtt-pl-mode` 走。
- **严格隔离**：`mode=pl` 时所有 GM / 副 DM 脚本（`deputy-common.ps1`）直接硬拒绝（`PL_MODE_BLOCKED`）；PL 脚本强制要求 `mode=pl` 且**强制非 GM 账号**（`PL_REQUIRES_NON_GM`），且严禁在 PL 模式下跑自由 `debug-eval`。

## 能做什么

1. **查看自己的卡 / 修改白名单内的叙事文本**：
   - 只读可查看自己拥有（`isOwner`）角色卡的任意字段；
   - **写入严格白名单**（PowerShell + 页面 JS 双重拦截）：仅允许修改传记、外貌、性格/理念/羁绊/缺点、阵营等 16 个纯文本字段与物品描述（`system.description.value`），**严禁修改 HP/AC/属性/法术位/资源/金币/等级/状态/效果/装备数值**（直接抛 `PL_FIELD_NOT_ALLOWED`）。每次写入先预演 DIFF、确认后才 `-Apply`，写完回读落回执。
2. **防超游战斗辅助（默认只推荐，不自动打；持续跨轮监听）**：
   - ① **严格防超游读取**：彻底过滤 GM 隐藏棋子（`hidden=true`）；对未获 `OBSERVER/OWNER` 权限的敌方/NPC 绝不读取精确 HP/AC/技能，仅看画布可见位置、距离、状态图标及公开血条百分比（`displayBars=30/50` 时）。
   - ② **持续跨轮监听**：不仅在别人回合监听，每次在你的回合给完推荐后也会自动在后台挂起带 `-SkipTurnKey` 的监听——哪怕你直接在 FVTT 手动打完点结束回合、没在对话里通知助手，下一轮轮到你时也会自动唤醒！
   - ③ **可选一键执行**：你在对话里回一句「执行 A」，助手才按顺序执行预排动作（`execute-turn --no-gm`、`advance=false`），绝不自动过回合。

## 规则

- **为 PL 打开独立监听窗口**：选 PL 模式时，由 `fvtt-launch-chrome.ps1` 启动独立的 PL 专用调试 Chrome（`chrome-profile-pl`，不影响日常浏览器）。玩家直接在该窗口登录玩家账号游玩，不用双开、不互踢，不索要/记录密码。
- **严禁越权与超游**：强制 `mode=pl`、强制非 GM 账号、严禁自由 `debug-eval`、写白名单防作弊、读遮罩防透视。
- **默认不执行 + 不自动过回合**：任何动作须当次明确同意，且 `advance=false`。
- **不确定就停**：`partial/indeterminate/超时`（或多 op 中前置已生效而后续被拒）→ 停止并记录，禁止重放；同一推荐只能执行一次。

## 怎么启用

在 `.fvtt-assistant.json` 里设 `"mode": "pl"`，或会话开头告诉助手「PL」让它运行 `fvtt-mode.ps1 -Mode pl`。首次可让助手跑（只装技能+写配置，**不会启动浏览器**；交互时也会先问身份）：

```powershell
pwsh -File .\onboard.ps1 -Mode pl -TargetUrl "http://<host>:<port>/game" -Workspace <工作区>
```

- `cdpPort` 必须是**你本人已登录浏览器**开放的调试端口。
- `mode=pl` 时 `check.ps1` 自动走 `--no-gm` 只读体检（账号、dnd5e、midi、可访问 Actor）；账号是 GM 只提示，不判失败。DM 身份仍走原来的 GM 体检（需要 GM 账号 + 专用调试 Chrome）。

## 快速用法

```powershell
$s = '<包根>\skills\fvtt-pl-mode\scripts'

# 我是谁 / 我的卡 / 我的回合 / 资源
pwsh -File "$s\fvtt-pl-status.ps1"
pwsh -File "$s\fvtt-pl-status.ps1" -Actions      # 我的 token 可 execute-turn 的动作（含 mode/exec）

# 看/改角色卡（任意字段；默认预演，确认后 -Apply；场景未链接棋子用 -Token <tokenId>）
pwsh -File "$s\fvtt-pl-actor.ps1" -Action list
pwsh -File "$s\fvtt-pl-actor.ps1" -Action show -Actor <actorId|精确名> -Field <任意路径>
pwsh -File "$s\fvtt-pl-actor.ps1" -Action set -Actor <id> -Set 'system.attributes.hp.value=12'
pwsh -File "$s\fvtt-pl-actor.ps1" -Action set -Token <unlinkedTokenId> -Set 'system.attributes.hp.value=8' -Apply
pwsh -File "$s\fvtt-pl-actor.ps1" -Action set -Actor <id> -PatchFile patch.json -Apply

# 不是我的回合：挂后台只读监听（轮到我就唤醒）
pwsh -File "$s\fvtt-pl-watch.ps1" -BattleId <id> -TimeoutSec 1800 -IntervalMs 3000

# 轮到我了：登记推荐 → 给用户看 → 用户说「执行 A」→
pwsh -File "$s\fvtt-pl-recommend.ps1" -File .tmp\pl-rec.json
pwsh -File "$s\fvtt-pl-execute.ps1" -RecId <r-...> -Option A -Confirm
```

执行前会再次核对：同一玩家账号、同一战斗回合（battleId/round/turnIndex/tokenId）、动作仍属于当前行动者且可立即执行、目标仍在场景。回合变了 → 推荐作废（`STALE`，不写世界），重新推荐即可。已执行的推荐不能重复用。

## 一键执行能覆盖什么、不能覆盖什么

- **可一键**：当前行动者的、可 `execute-turn` 立即执行的动作（攻击、豁免、治疗、功能等），可带目标与 `input`（如 `attackRollMode`、`spellLevel` 等受支持项）；一个选项可包含多个顺序 op，中途失败即停。
- **只能手动**（列为手动选项，由你在角色表/画布上点）：带模板/`wait-for-human` 的活动（如火球术的 AoE 放置）、移动、反应/传奇/巢穴动作、`Disengage`、引擎不支持的 activity。
- **权限现实**：非 GM 会话对**不属于自己的目标**扣血/改状态可能被服务器拒绝，或由 midi 留给 GM 结算；脚本会回读并如实显示 HP 变化（可能没变）。这不是重试理由——让玩家/GM 从聊天卡处理。

## 出错时怎么办

| 现象 | 含义 / 处理 |
|---|---|
| `PL_ACTOR_NOT_FOUND_OR_NOT_OWNED` / `PL_NOT_OWNER` | 当前账号对该 Actor 没有拥有者权限（或名字不唯一）；用 `-Action list` 看实际可访问的 Actor。GM 账号下列表会列全部 |
| CDP 连不上 | 浏览器的调试端口没开或地址不对。检查你自己的浏览器与 `cdpPort`；PL 身份不启动新浏览器 |
| `PL_NOT_MY_TURN` | 还没轮到你。挂 `fvtt-pl-watch.ps1` 等唤醒 |
| `PL_EXEC STALE` / `EXPIRED` / `CONSUMED` | 回合变了/推荐过期/已执行过。重读状态，重新推荐；不会写世界 |
| `PL_EXEC REJECTED`（exit 1） | 首个 op 即被 execute-turn 拒绝（未生效），推荐记 `failed`；重读状态后重新推荐 |
| `PL_EXEC STOP-INDETERMINATE`（exit 5） | 执行结果不确定（partial/indeterminate/超时，或多 op 中前置 op 已生效而后续 op 失败/被拒）。**不要重放**；先重读状态并向用户报告 |
| `PL SET-UNVERIFIED`（exit 4） | 写入后回读与预期不一致（Foundry 拒绝/数据模型规整/路径不存在）；看回执，不要假装成功 |
| `NEEDS_CONFIRM`（exit 3） | 还没带 `-Confirm`：只是预检，未写入。等用户同意再带 `-Confirm` |

## 边界与未验证

- **已真机实测（2026-12-19，Foundry 13.351 / dnd5e 5.3.3 / Midi-QOL 13.0.63 / arcanedesk-cli 0.3.1，非 GM 玩家账号）**：专用 PL 窗口启动、只读状态/动作/距离/防超游遮罩、写数值白名单拦截、推荐登记与过期拦截、`execute-turn --no-gm`（`advance=false` 实扣法术位）、跨轮自动唤醒与战斗结束唤醒全部实测通过；离线回归 45+ 项全绿。
- **事件驱动监听（长轮次友好）**：`fvtt-pl-watch.ps1` 优先使用浏览器内 `Hooks.on('updateCombat'/'deleteCombat'/'createCombat')` 毫秒级唤醒 + 45 秒心跳续租（默认 `-TimeoutSec 3600`，等 30 分钟仅 ~40 次 CLI 往返）；3 人及以上团战中监听到前一位正在行动时会在 FVTT 弹提示并输出 `PL_ON_DECK`，可切入 `-HighDensity`（5 秒保底心跳）精准衔接。
- **每回合提速**：`battle-context` 按 `battleId` 缓存仅属于自己 token 的动作表（`-RefreshActions` 可强刷），`fvtt-pl-recommend.ps1` 支持 `-Json` 直传，大幅减少每回合 CLI 往返。

## 文件

- 技能总纲：`skills\fvtt-pl-mode\SKILL.md`
- 脚本：`skills\fvtt-pl-mode\scripts\`（`fvtt-pl-status.ps1`、`fvtt-pl-actor.ps1`、`fvtt-pl-watch.ps1`、`fvtt-pl-recommend.ps1`、`fvtt-pl-execute.ps1`、`fvtt-pl-common.ps1`、`js\*.js`）
- 身份记录：`skills\fvtt-onboarding\scripts\fvtt-mode.ps1`
- 本地状态：`<stateDir>\pl\recommendations\`、`<stateDir>\pl\receipts\`

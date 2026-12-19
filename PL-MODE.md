# PL 模式（玩家辅助）— FVTT Assistant

PL 是给**玩家**用的适度辅助：能看/能改什么以 **Foundry 账号权限**为准，脚本不再自己加一层「白名单/非 GM 拒绝」；但仍**默认不自动执行**，也不替你过回合。

## 身份：每次启动都先问，默认 DM

每次新会话开始（或开始用 FVTT 辅助前），助手会先问：

> 这次您是 **DM（默认）** 还是 **PL（玩家）**？

- 直接回车/不回答/说「默认」→ **DM**（走 `fvtt-onboarding` / `fvtt-arcanedesk-local` 的 GM 流程）。
- 答 PL → 助手运行 `skills\fvtt-onboarding\scripts\fvtt-mode.ps1 -Mode pl`（写 `"mode":"pl"`），之后按本文件/`fvtt-pl-mode` 走。
- 答 DM 时用 `-Mode dm`（写 `"mode":"gm"`）。**每次启动重新问**，不沿用上次答案（配置里的 `mode` 只是记录）。
- `mode` 不再是脚本之间的封锁线：`mode=pl` 不会让 GM/副 DM 脚本自动拒绝，`mode=gm` 也不会让 PL 脚本拒绝。真正的约束是 Foundry 的文档权限（`isOwner` 等）与 CLI 自身门禁；写不进去就如实报错。

## 能做什么

1. **改角色卡信息**：查看/修改自己能访问的 Actor（`isOwner`；GM 天然可访问全部）——任意字段路径都可以试（`-Field` 读、`-Set`/`-PatchFile` 写，`-Item` 同样对物品字段），由 Foundry 权限和数据模型校验决定是否生效。每次写入先预演 DIFF、你确认后才 `-Apply`，写完回读；不一致会明说并留本地回执。
2. **战斗适度托管（默认只推荐，不自动打）**：
   - ① 只读监听：轮到你的 token 时，后台任务结束并唤醒助手；
   - ② 战术推荐：助手读战况与可用动作，给出 2~3 个选项（理由、风险、哪个可一键执行哪个要手动）；
   - ③ 可选一键执行：你在对话里回一句「执行 A」，助手就把选项 A 预排的动作按顺序执行完（`execute-turn --no-gm`、`advance=false`）。你不说，它不动。

## 规则

- **同一账号、同一浏览器会话**：PL 身份直接连你已登录的浏览器，不另外启动/新建 Chrome 窗口或 profile（`mode=pl` 时 `fvtt-launch-chrome.ps1` 也会拒绝），不 `login`、不切账号、不要密码。连不上 CDP 端口时只报错，不自行起浏览器。
- **权限由 Foundry 把关**：不做字段白名单，不因账号是 GM 就拒绝 PL 脚本；`PL_ACTOR_NOT_FOUND_OR_NOT_OWNED` 只是说明当前账号对该 Actor 没有拥有者权限（或名字不唯一）。
- **默认不执行**：没有后台自动开打。任何动作都要你在看到方案后当次明确选择（例如「执行 A」）。
- **不自动过回合**：执行选项只做动作（`advance=false`），不调用 `next-turn`。
- **不确定就停**：`partial/indeterminate/超时` → 停止并记录，不重放；同一推荐只能执行一次。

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

# 看/改角色卡（任意字段；默认预演，确认后 -Apply）
pwsh -File "$s\fvtt-pl-actor.ps1" -Action list
pwsh -File "$s\fvtt-pl-actor.ps1" -Action show -Actor <actorId|精确名> -Field <任意路径>
pwsh -File "$s\fvtt-pl-actor.ps1" -Action set -Actor <id> -Set 'system.attributes.hp.value=12'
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
| `PL_EXEC REJECTED`（exit 1） | execute-turn 被拒绝或未生效，推荐记 `failed`；重读状态后重新推荐 |
| `PL_EXEC STOP-INDETERMINATE`（exit 5） | 执行结果不确定（partial/indeterminate/超时）。**不要重放**；先重读状态并向用户报告 |
| `PL SET-UNVERIFIED`（exit 4） | 写入后回读与预期不一致（Foundry 拒绝/数据模型规整/路径不存在）；看回执，不要假装成功 |
| `NEEDS_CONFIRM`（exit 3） | 还没带 `-Confirm`：只是预检，未写入。等用户同意再带 `-Confirm` |

## 边界与未验证

- 脚本用离线假 CLI + 模拟页面对象自测（v0.4.1 调整后同套覆盖：任意字段/权限语义/预演/回读/监听/推荐校验/确认闸门/stale/expired/indeterminate/重复执行/身份切换），**未在真实世界账号上实测**。首次使用请先只读跑 status/-Actions，再拿低风险动作验证 `execute-turn --no-gm`、权限与 midi 结算效果。
- 依赖 CLI 0.3.1：`--no-gm` 只被 `turn-context`/`battle-context`/`execute-turn` 等接受；`debug-eval` 不强制 GM；`execute-turn` 支持 `actions[] + advance:false`。换版本先只读探测。
- 不提供专用操作：移动/寻路/借机、模板/待人类活动、反应窗口、传奇/巢穴动作、死亡豁免、升级/进阶、新增/删除物品。改卡不限字段，但改活动/效果/flags 等是否被 Foundry 接受、是否破坏数据模型，由实际系统与 Foundry 校验决定；不确定时先在角色表上手动改。
- 后台监听依赖浏览器标签页可达；Chrome 对后台页的定时器节流只影响轮询间隔精度，不影响结果。

## 文件

- 技能总纲：`skills\fvtt-pl-mode\SKILL.md`
- 脚本：`skills\fvtt-pl-mode\scripts\`（`fvtt-pl-status.ps1`、`fvtt-pl-actor.ps1`、`fvtt-pl-watch.ps1`、`fvtt-pl-recommend.ps1`、`fvtt-pl-execute.ps1`、`fvtt-pl-common.ps1`、`js\*.js`）
- 身份记录：`skills\fvtt-onboarding\scripts\fvtt-mode.ps1`
- 本地状态：`<stateDir>\pl\recommendations\`、`<stateDir>\pl\receipts\`

---
name: fvtt-pl-mode
description: FVTT Assistant 的 PL（玩家）模式：为玩家提供适度辅助——查看/修改自己的角色卡（任意可写字段）、监听自己的回合并推荐战术、玩家明确同意后「一键执行」推荐选项。每次会话启动先问身份（DM 默认 / PL 玩家）；PL 流程面向非 GM 玩家，但不再设额外白名单或拒收 GM 账号——实际可写范围由 Foundry 账号权限决定。当用户选择 PL 身份、说「我是玩家」「帮我改我的角色卡」「轮到我时提醒我」「推荐一下这回合怎么打」「执行 A」时使用。默认不自动执行；不另开浏览器窗口；不自动过回合。
---

# FVTT Assistant · PL（玩家）模式

> 适用于 Foundry VTT 13.x + dnd5e 5.x + midi-qol 13.x；基线 CLI 0.3.1。
> PL 流程面向玩家（通常是非 GM 账号）：能看/能改什么以 Foundry 账号权限为准（`isOwner`、文档权限、CLI 自身门禁），脚本不再加一层权限白名单。GM/副 DM 玩法见 `fvtt-deputy-dm` / `fvtt-combat-dm`。

## 0. 身份与原则（先看）

1. **每次会话启动先问身份**：第一件事问用户「这次您是 DM 还是 PL（玩家）？」——**默认 DM**（未回答/说默认/直接给任务 → 按 DM）。
   - 用户答 PL → 运行 `fvtt-onboarding/scripts/fvtt-mode.ps1 -Mode pl`（写 `"mode":"pl"`），并按本 skill 行事。
   - 用户答 DM → `fvtt-mode.ps1 -Mode dm`（写 `"mode":"gm"`）。
   - 每次启动都重新问，不沿用上次答案；配置不存在的首次接入由 `fvtt-onboard.ps1` 在引导里问身份。
2. **权限交给 Foundry 账号**：不再有字段白名单，不因当前账号是 GM 就拒绝 PL 脚本。`actor.isOwner` 等只是 Foundry 自己的权限语义（GM 天然拥有全部；非 GM 只拥有被授予的 Actor）。写不进去（Foundry 拒绝、数据模型校验不过、CLI 返回错误）就如实报告，不猜、不重放。
   - 已知的工具侧门禁（CLI 0.3.1）：`doctor`、`actor-*`、`use-action`、`apply-token-state`、`start-combat` 等仍要求 GM，所以 PL 脚本不依赖它们，改用 `debug-eval`、`turn-context --no-gm`、`battle-context --no-gm`、`execute-turn --no-gm`。这与越权无关，是 CLI 的限制。
3. **同一账号、同一浏览器会话**（用户明确的约束）：连接用户本人已经登录的浏览器（配置里的 `targetUrl`/`cdpPort`/`profile`）。
   - **不启动、不新建浏览器窗口或 profile**，不调用 `fvtt-launch-chrome.ps1`、`onboard` 的启动步骤、`arcanedesk-cli login`；`mode=pl` 时 `fvtt-launch-chrome.ps1` 本身也会拒绝。
   - 不切换账号，不索要/记录密码。若连不上浏览器 CDP 端口：告诉用户，不要自行启动 Chrome。
4. **默认不自动执行**：只做「监听回合 → 推荐战术」。任何动作必须由用户在看到方案后**当次明确同意**（例如回复「执行 A」），才可运行 `fvtt-pl-execute.ps1 ... -Confirm`。不存在后台自动开打；`-Confirm` 只能由 agent 在拿到用户同意后传入，绝不能自己加。
5. **执行选项不自动过回合**：只用 `execute-turn --no-gm` 且 `advance=false`；不调用 `next-turn`、不点结束回合。回合推进由用户/GM 自己操作。
6. **不确定就停**：`execute-turn` 返回非 `completed`（`partial`/`indeterminate`/超时/传输错误）→ 立刻停、记录、**不要重放**；先重读状态并向用户报告。同一份推荐只能执行一次。
7. 规则/译名以实际 item/activity 数据与本地《5E 不全书》为准，不凭记忆造。改卡虽然不限字段，但**先给用户看变更摘要（脚本默认预演），确认后再 `-Apply`**；写完回读。

## 1. 身份标记与配置

- 每次会话开头先问用户（见 §0.1）；`fvtt-onboarding/scripts/fvtt-mode.ps1 -Mode dm|pl` 把选择写进配置文件：`dm` → `"mode":"gm"`，`pl` → `"mode":"pl"`。
- 配置在项目根 `.fvtt-assistant.json`（脚本自动向上找）；环境变量 `FVTT_MODE=gm|pl` 可临时覆盖。`mode` 缺省按 `gm`。
- **`mode` 只是身份/默认流程标记，不再是脚本互斥墙**：`mode=pl` 不会让 GM/副 DM 脚本自动拒绝，`mode=gm` 也不会让 PL 脚本拒绝。能不能做仍由 Foundry 权限与 CLI 门禁决定（例如非 GM 跑需要 GM 的 CLI 命令会失败，那是预期）。
- `mode=pl` 时仍保留两个行为：`fvtt-onboard` 不启动浏览器；`fvtt-check.ps1` 走 `--no-gm` 只读分支（账号、系统、midi、可访问 Actor，不再因账号是 GM 判 FAIL）。`fvtt-launch-chrome.ps1` 在 `mode=pl` 时拒绝启动新窗口。

```json
{
  "mode": "pl",
  "targetUrl": "http://<host>:<port>/game",
  "cdpPort": 9333,
  "profile": "foundry",
  "stateDir": ".fvtt-assistant/state",
  "ledgerDir": ".fvtt-assistant/battles"
}
```
引导：`onboard.ps1 -Mode pl -TargetUrl <url> -Workspace <工作区>` 只写配置/装技能，**不会启动 Chrome**；用户答 PL 后也可先让 `fvtt-mode.ps1` 记录，再直接跑 `fvtt-pl-status.ps1`。

## 2. 能力边界（CLI 0.3.1）

| 用途 | 可用方式 | 说明 |
|---|---|---|
| 读身份/我的卡/token/资源 | `fvtt-pl-status.ps1`（内部 `debug-eval` 自写只读 JS） | 输出当前账号是否 GM（`gm=yes/no`）与能找到的 owned Actor/token；范围由 Foundry 权限决定 |
| 改卡 | `fvtt-pl-actor.ps1`（`debug-eval` → `actor.update` / `item.update`） | 任意字段/路径都可尝试；是否写入由 Foundry 权限与数据模型决定；脚本做预演、回读与回执 |
| 读回合/战斗上下文 | `turn-context --no-gm`、`battle-context --no-gm --stdout` | CLI 只在这几个命令支持 `--no-gm` |
| 执行动作 | `execute-turn --no-gm`（`advance:false`） | 仅 `execution=immediate` 且属于当前行动者的动作；目标与伤害结算仍受 Foundry/midi 权限约束 |
| 战斗监听 | `fvtt-pl-watch.ps1`（只读轮询到我的回合） | 后台 job 结束唤醒会话；不触发任何执行 |
| 推荐/执行 | `fvtt-pl-recommend.ps1` → 用户同意 → `fvtt-pl-execute.ps1 -Confirm` | 本地状态在 `<stateDir>\pl\`，不写世界 |

**CLI 层面要求 GM 的命令（PL 脚本不走这些）**：`arcanedesk-cli doctor`、`actor-get/actor-search/actor-read/actor-update/actor-edit`、`use-action`、`apply-token-state`、`start-combat`、`token-details`、`token-actions`、`next-turn`。
**一键执行仍不支持**：带模板/`wait-for-human` 的活动（火球等 AoE 模板）、移动、反应/传奇动作、灵巧脱身等（这是「能不能用 execute-turn 自动化」的限制，不是权限问题）。把它们写成 `executable:false` 的手动选项让用户自己点。
> `fvtt-pl-status.ps1 -Actions` 会把 `execution=wait-for-human` 的动作也列出来并标明，方便推荐时避开/标注为手动。

## 3. 脚本一览（`<s>` = 本 skill 的 `scripts\`；身份记录见 `fvtt-onboarding\scripts\fvtt-mode.ps1`）

| 脚本 | 作用 |
|---|---|
| `fvtt-pl-common.ps1` | 读配置、`debug-eval` 封装、`turn-context`/`battle-context`/`execute-turn --no-gm` 封装、`Get-PlIdentity`（只确认 ready 并返回身份；不按 GM/非 GM 拒绝） |
| `fvtt-pl-status.ps1` | 只读状态：我是谁（gm=yes/no）、可访问的 Actor/token、战斗 R/index/active、是否我的回合、生命/法术位/职业资源/专注；`-Actions` 列这些 token 的 execute-turn 动作（含 `mode`/`exec`/`optional`）；`-Full` 列场景 token；`-Json` 机读 |
| `fvtt-pl-actor.ps1` | 改卡：`-Action list|show|set`；`-Field <任意路径>` 读单字段；`-Set path=value` 或 `-PatchFile <json>` 写任意字段；默认预演，用户确认后 `-Apply` 写入并回读、落本地回执；`-Item <id|名>` 对物品做同样的事 |
| `fvtt-pl-watch.ps1` | 只读监听：等「当前行动者是我拥有的 token」→ 输出 `PL_MY_TURN ...` 退出（挂后台 job 用）；也支持 `-BattleId` 下 `PL_ENDED`/`PL_BATTLE_CHANGED`/`PL_TIMEOUT` |
| `fvtt-pl-recommend.ps1` | 校验并登记推荐 `-File rec.json [-TtlSec 900]`：只在当前行动者属于我的回合；battleId/round/turnIndex/tokenId 按实时状态写入；executable 选项的每个 actionId 必须属于当前行动者、`execution=immediate` 且目标 token 在当前场景；落 `<stateDir>\pl\recommendations\r-*.json` 与 `latest.json` |
| `fvtt-pl-execute.ps1` | `-RecId <id> -Option <A>` 校验计划（无 `-Confirm` → `NEEDS_CONFIRM`，exit 3；`-DryRun` → exit 0）；用户同意后 `-Confirm`：再次核对账号/回合/动作/目标 → 逐 op `execute-turn --no-gm`（`advance=false`）→ 回读 HP/资源 → 回执 + 状态机 |

页面端 JS 在 `scripts\js\`（`identity/status/actor/watch/live.js`），由 PS 以 `@file` 传给 `debug-eval`，参数经 `--arg` JSON。

### 退出码约定（execute）
`0` 完成 / `-DryRun` 预检；`3` 需要用户确认（未写入）；`4` 推荐过期/作废（stale）/已消费/非可执行选项/他人推荐；`5` 执行不确定（indeterminate/partial/超时）→ **禁止重放**；`1` 被拒绝/失败（未生效或未完成，需重新推荐）。其他异常会以 `PL_*` 错误抛出。

## 4. 流程 A：查看 / 修改角色卡

```powershell
$s = '<本 skill 的 scripts 目录>'
pwsh -File "$s\fvtt-pl-actor.ps1" -Action list
pwsh -File "$s\fvtt-pl-actor.ps1" -Action show -Actor <actorId|精确名>
pwsh -File "$s\fvtt-pl-actor.ps1" -Action show -Actor <id> -Field system.details.biography.value   # 看任意字段全文
pwsh -File "$s\fvtt-pl-actor.ps1" -Action show -Actor <id> -Item "长剑" -Field system.description.value
# 1) 预演（默认不写）：单字段 -Set，或多字段/复杂值用 -PatchFile
pwsh -File "$s\fvtt-pl-actor.ps1" -Action set -Actor <id> -Set "system.attributes.hp.value=12"
pwsh -File "$s\fvtt-pl-actor.ps1" -Action set -Actor <id> -PatchFile patch.json
# 2) 把 DIFF 给用户看，得到当次确认后：
pwsh -File "$s\fvtt-pl-actor.ps1" -Action set -Actor <id> -PatchFile patch.json -Apply
```
- **不再有字段白名单**：`-Field` / `-Set` / `-PatchFile` 接受任意路径（如 `system.details.level`、`system.attributes.hp.max`、`flags.*`、物品 `system.quantity`……）。真正能否写入由 Foundry 权限、数据模型校验与 CLI/Foundry 版本决定；写失败会原样报错，写入后回读不一致会报 `PL_SET-UNVERIFIED`（exit 4）并留下回执。
- `patch.json` 顶层是 `{ "<路径>": <值>, ... }`，值保持 JSON 原类型。
- `-Set` 从 `pwsh -File` 调用时一次只传一个字符串（`path=value`）；多字段一律 `-PatchFile`。`-Set` 的值类型按该字段**当前值**推断：当前是字符串→按原样字符串；数字/布尔→按数字/布尔解析；新字段或原值为 null/对象/数组→尝试按 JSON 解析（对象、数组、`true/false/null`、带引号的字符串），失败则按字符串。
- `-Item` 同样不限字段（名字、描述、数量、装备状态、activity 参数……由 Foundry 校验）；不提供新增/删除物品的专用操作，需要时可在角色表上做，或让助手用 `debug-eval` 按其权限处理（写前确认）。
- 回执在 `<stateDir>\pl\receipts\actor-*.json`，含原值/新值。要恢复原值：用同一路径把原值放回 `-Set/-PatchFile` 再走预演→确认→`-Apply` 即可（同样受 Foundry 校验）。
- `PL SET-OK` 只表示已写入并回读一致。

## 5. 流程 B：战斗适度托管（监听 → 推荐 → 用户同意 → 一键执行）

### 5.1 开局 / 读状态
```powershell
pwsh -File "$s\fvtt-pl-status.ps1"                # 我是谁（gm=yes/no）、是否我的回合、我方 HP/资源
pwsh -File "$s\fvtt-pl-status.ps1" -Actions       # 额外列我的 token 可 execute-turn 的动作
```
看 `PL USER ... gm=...`、`PL BATTLE ...`、`PL TURN mine=yes|no`、`PL MY TOKENS`、`PL MY ACTORS`。`mine` 来自 Foundry 的 `isOwner`：非 GM 只看得到自己的 token；GM 账号下所有 token 的 `isOwner` 都为 true，所以会列全部——这符合 Foundry 权限，不用惊讶。

### 5.2 不是我的回合 → 挂监听（后台 job），然后结束本轮回复
```powershell
pwsh -File "$s\fvtt-pl-watch.ps1" -BattleId <battleId> -TimeoutSec 1800 -IntervalMs 3000
# （也可不带 -BattleId：等到任意进行中战斗轮到我的 token）
```
- 在 DSH 里用后台 job（`run_in_background`）跑它；**job 完成会唤醒本会话**，醒来先重读 `fvtt-pl-status.ps1` 再行动。
- 输出：`PL_MY_TURN round= index= token= name=`（停）；`PL_TIMEOUT`（停，需要时再挂）；`PL_ENDED`/`PL_BATTLE_CHANGED`（战斗结束/换了战斗，重读状态，必要时重挂）；`PL_WATCH_ERROR ...`（exit 1，报给用户）。
- 监听只读，不会替你结束回合或掷骰。其它会话在后台时 Chrome 会节流定时器——保持浏览器页面处于前台/可见更稳；监听轮询本身不依赖 midi 工作流。
- 战斗不在进行时不必挂；若在开战前想等待，可不带 `-BattleId` 挂上。

### 5.3 轮到我了 → 出战术推荐（先不执行）
1. 重读 `fvtt-pl-status.ps1` / `-Actions`；需要更多细节时读 receipt/`-Json`（或 `battle-context --no-gm --stdout` 存文件后只提摘要）。
2. **适度思考**（3~5 句）：相比上一轮的变化（谁掉血、谁倒下、谁靠近、状态）；2~3 个可行选项及代价/风险（借机、远程劣势、站位、资源、专注）；推荐哪个及理由。别只报骰子不说依据。
3. 把选项写成 JSON 并用 `fvtt-pl-recommend.ps1` 登记（示例）：
```json
{
  "summary": "地精已在长剑 5ft 内，HP 10/12；我 HP 20/24，1 环位还剩 2。",
  "options": [
    { "id": "A", "label": "长剑攻击地精", "rationale": "命中 1d8+3 大概率击杀，省法术位", "risk": "近身；若未死不补刀会吃反击", "executable": true,
      "ops": [ { "actionId": "a2_slash", "targetTokenIds": ["<地精tokenId>"], "input": { "attackRollMode": "normal" } } ] },
    { "id": "B", "label": "后撤到石柱后", "rationale": "自保", "risk": "本回合不输出", "executable": false, "manual": "移动 30ft 到石柱后（本版一键执行不含移动）" }
  ]
}
```
```powershell
pwsh -File "$s\fvtt-pl-recommend.ps1" -File .tmp\pl-rec.json -TtlSec 900
```
- 规则：只在当前行动者属于我的回合；`id` 字母开头≤16；`executable` 为布尔；executable 的 `ops` 每项只支持 `actionId`/`targetTokenIds`/`input`，`actionId` 必须来自 `-Actions` 里且 `exec=immediate`（`wait-for-human` 会被拒）；`input` 仅 `attackRollMode`、`spellLevel`、`declaredRiders`、`selections`、`allocation`、`targetSpec`；目标必须在当前场景；最多 6 个选项、每个 8 个 op。`executable:false` 的选项用 `manual` 写清用户要自己怎么点。
- 登记成功后输出 `PL_REC id=r-...`、每项 `OPTION A exec=1 ...`、`STORE ...`、`NEXT ...`。**这时还没有任何动作被执行。**
4. **把推荐展示给用户**：一段简短分析 + 选项 A/B/C（说明哪个可一键执行、哪个要手动），并明确说：
   > 想执行哪个直接回复「执行 A」；我不会自动行动。
   （若当前界面支持快捷操作/按钮，可把选项做成用户点一下即回复「执行 A」的入口；本质仍是用户的一次明确选择。）
5. 结束本轮，等待用户。**不要**在同一条消息里直接调用 execute。

### 5.4 用户同意 → 一键执行
用户说「执行 A」/「就用 A」后：
```powershell
pwsh -File "$s\fvtt-pl-execute.ps1" -RecId <r-xxxx> -Option A -Confirm
```
- `-Confirm` 是闸门：没有用户当次同意时只能用不带 `-Confirm` 的预检（输出 `NEEDS_CONFIRM`，exit 3）或 `-DryRun`，不得写入。
- 执行前脚本会重新核对：还是同一账号、推荐未过期未消费、同一 battleId/round/turnIndex/tokenId 仍是这个行动者的回合、每个 actionId 仍可执行且 immediate、目标仍在场景。任一不符 → `PL_EXEC STALE` / `EXPIRED`（exit 4），不写世界；重读状态后**重新推荐**（旧推荐已作废）。
- 每个 op 独立一次 `execute-turn --no-gm`，`advance=false`；op 全部成功 → `PL_EXEC DONE ...`、`PL AFTER ...`、逐目标 `HP 旧->新`、`PL ME hp=... spells=... res=... conc=...`、`RECEIPT <path>`；推荐状态变 `executed`。
- 失败分支：`PL_EXEC REJECTED`（exit 1，被拒/未生效，推荐记 `failed`）；`PL_EXEC STOP-INDETERMINATE`（exit 5，推荐记 `indeterminate`，**不要重放**，先重读状态并向用户说明）。`PL_EXEC CONSUMED`（exit 4，已执行过）也不要再放行。
- 执行后如果需要继续（仍是自己回合、还有资源）：重读状态 → 重新出推荐/新的 rec，旧 rec 不能复用。用户也可以选择手动在角色表上操作。

### 5.5 一键执行的分工
- **可一键**：当前行动者自己的 `execution=immediate` 动作（攻击/豁免/治疗/功能等能走 `execute-turn` 的 activity），可带 `targetTokenIds` 与受支持的 `input`。每份推荐可选多个 op（顺序执行，中途失败即停）。
- **只能手动**：模板/AoE 放置（`wait-for-human`）、移动、反应、传奇/巢穴动作、`Disengage`、需要额外确认弹窗或引擎不支持的活动。把它们列为手动选项，由用户在角色表/画布上点。
- **权限现实**：非 GM 会话下，midi/Foundry 对**不属于自己的目标**扣血/改状态可能被服务器拒绝或被模块留给 GM 结算；脚本会如实回读并显示 HP 变化（可能不变）。这不是失败重试的理由——让用户/GM 从聊天卡处理。是否生效取决于世界权限与 midi 设置，**未在真实玩家账号实测**。

## 6. 常见问题与处理
- 身份未定/用户改口：先问清 DM（默认）还是 PL，用 `fvtt-mode.ps1 -Mode dm|pl` 记录，再按对应流程走。
- 当前账号是 GM：PL 脚本照常可用（`gm=yes`），范围由 Foundry 权限决定；若用户其实要 GM/副 DM 玩法，切回 DM 身份与 `fvtt-deputy-dm`/`fvtt-combat-dm`。
- `PL_NOT_MY_TURN`（recommend）/ `STALE`（execute 后回合变了）：等我的回合再推荐；旧的推荐不能执行。
- CDP 连不上：浏览器的调试端口没开或地址不对。告诉用户检查其浏览器/端口；**不要启动新 Chrome**（PL 身份下）。
- `PL_REC_INVALID ...`：推荐 JSON 不合规，按消息修正（通常是 actionId 不在 `-Actions` 列表、execution 不是 immediate、目标不在场景或字段拼错）。
- `PL SET-UNVERIFIED ...`：写入后回读与预期不一致（Foundry 拒绝/数据模型规整/字段不存在）；把回执与差异给用户看，不要假装成功。
- `PL_ACTOR_NOT_FOUND_OR_NOT_OWNED` / `PL_NOT_OWNER`：账号对该 Actor 没有拥有者权限（或名字不唯一）；用 `-Action list` 看实际可访问的 Actor。GM 账号下的 list 会列全部 Actor。
- 用户说「就按你推荐的打」但没指定哪个选项：若只有一个选项可按该选项；多个选项/含手动项要先确认具体选项。
- 用户中途改主意/自己点了别的动作：之前的 rec 可能已 STALE；重新读状态再推荐。
- 用户问规则：查 `fvtt-rules-lookup.ps1`（可选，本地 5E 不全书）或实际 item/activity 数据；不凭记忆。

## 7. 状态文件（本地，`<stateDir>\pl\`）
- `recommendations\r-*.json`：推荐（含 `status`: `issued`/`executing`/`executed`/`stale`/`expired`/`failed`/`indeterminate`、`options`、`battleId`、`round`、`turnIndex`、`tokenId`、`userId`、`expiresAt` 等）；`latest.json` 是最近一份副本。
- `receipts\actor-*.json`、`receipts\r-*.json`：改卡与执行的回执（原值/新值/响应/回读）。
- 这些文件只在本机；不写进 Foundry 世界。

## 8. 未验证 / 边界
- 本 skill 的脚本用**离线假 CLI + 模拟页面对象**自测（2026-12-19 两轮：初版 v0.4.0 34 项；v0.4.1 调整后同样覆盖权限/任意字段/预演/回读/监听/推荐校验/确认闸门/stale/expired/indeterminate/重复执行/身份切换等）。**未在真实世界账号上实测**；首次使用请先只读跑 `fvtt-pl-status.ps1`、`-Actions`，再拿低风险动作验证 `execute-turn --no-gm` 与你的 Foundry/midi 版本。
- 依赖 CLI 0.3.1 的以下行为：`--no-gm` 仅被 `turn-context`/`battle-context`/`execute-turn` 等接受；`debug-eval` 不要求 GM；`execute-turn` 支持 `actions[]` + `advance:false`。换版本先只读探测。
- 不提供专用操作：移动/寻路/借机、模板/待人类活动、反应窗口、传奇/巢穴动作、死亡豁免、升级/进阶、新增/删除物品。改卡虽不限字段，但改活动/效果/flags 等是否被 Foundry 接受、是否破坏数据模型，由实际系统与 Foundry 校验决定；不确定时先让用户在角色表上手动改。
- 字段路径以实际 dnd5e 数据模型为准；若路径不存在，`show` 返回空/`null`，写入后可能回读不一致（`PL_SET-UNVERIFIED`）。
- 后台监听依赖浏览器标签页可达；Chrome 对后台页的定时器节流只影响轮询间隔精度，不影响结果。

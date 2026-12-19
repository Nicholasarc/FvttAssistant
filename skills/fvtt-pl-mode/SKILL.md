---
name: fvtt-pl-mode
description: FVTT Assistant 的 PL（玩家）模式：为玩家提供严格受限、防越权且防超游的适度辅助——查看自己的角色卡并仅修改白名单内的叙事/传记/外貌/物品描述文本、持续跨轮监听自己的回合并基于可见情报推荐战术、玩家明确同意后「一键执行」推荐选项。每次会话启动先问身份（DM 默认 / PL 玩家）；PL 强制 mode=pl、强制非 GM 账号、硬隔离 GM/副 DM 脚本、严禁自由 debug-eval、严禁偷读敌方未公开数值与隐藏棋子、严禁篡改数值/资源/金钱/装备。当用户选择 PL 身份、说「我是玩家」「帮我改背景/外貌」「轮到我时提醒我」「推荐一下这回合怎么打」「执行 A」时使用。默认不自动执行；不自动过回合。
---

# FVTT Assistant · PL（玩家）模式

> 适用于 Foundry VTT 13.x + dnd5e 5.x + midi-qol 13.x；基线 CLI 0.3.1。
> **核心安全原则（基于真实 Foundry 13.351 实测）**：Foundry 客户端会把场景中所有 Token（甚至 `permission=0` 敌方怪物的完整 HP/AC/技能和 `hidden=true` 伏兵）同步到浏览器内存，且允许玩家任意改自己角色卡上的数值。**绝不能把防越权寄托在 Foundry 账号权限上**——本套脚本在插件自身层面落实严格隔离与防超游红线。

## 0. 身份与硬性红线（严禁越权）

1. **每次会话启动先问身份**：第一件事问用户「这次您是 DM 还是 PL（玩家）？」——**默认 DM**（未回答/说默认/直接给任务 → 按 DM）。
   - 用户答 PL → 运行 `fvtt-onboarding/scripts/fvtt-mode.ps1 -Mode pl`（写 `"mode":"pl"`），并按本 skill 行事。
   - 用户答 DM → `fvtt-mode.ps1 -Mode dm`（写 `"mode":"gm"`）。
   - 每次启动都重新问，不沿用上次答案。
2. **严格模式隔离 + 强制非 GM 账号**：
   - `mode=pl` 时，`deputy-common.ps1` 会**硬拦截所有 GM / 副 DM 脚本**（抛 `PL_MODE_BLOCKED`）；
   - `fvtt-pl-mode` 全部脚本要求 `mode=pl`（`PL_MODE_NOT_ACTIVE`）且页面端 JS 强制校验 `game.user.isGM !== true`（`PL_REQUIRES_NON_GM`）。**严禁在 PL 模式下使用 GM 账号**。
   - **严禁在 PL 模式下调用任意自由 `arcanedesk-cli debug-eval`** 或任何非 `fvtt-pl-mode` 的写入/读取脚本——只能运行本 skill `scripts\` 下经审计的脚本。
3. **严格防超游读取遮罩（绝不开透视挂）**：
   - **GM 隐藏棋子（`hidden === true`）**：`status.js`/`live.js`/`watch.js`/`actor.js` 彻底过滤，不显示、不测距、不可作为目标。
   - **无观察权限单位（`!isOwner && permission < 2`）**：**严禁读取和暴露精确 HP、精确 AC、物品清单、法术位、豁免/抗性**；仅显示玩家在画布/先攻表本就可见的名称、坐标/距离、状态图标、是否 defeated，以及当 `displayBars` 对全员公开（`30`/`50`）时的粗略血条百分比 `bar=~XX%`。
4. **严格写白名单（严禁改数值/作弊）**：
   - `fvtt-pl-actor.ps1` 与 `actor.js` **双重强制白名单**，只允许修改自己拥有（`isOwner`）角色卡的**纯文本叙事/外貌字段**（`system.details.biography.value/public`、`appearance`、`trait`、`ideal`、`bond`、`flaw`、`alignment`、`gender`、`eyes`、`height`、`faith`、`hair`、`skin`、`age`、`weight`）与物品描述（`system.description.value`）。
   - **严禁修改** HP/AC/属性/法术位/资源/金币/等级/经验/状态/效果/物品数量/伤害/活动等任何数值或规则字段（直接抛 `PL_FIELD_NOT_ALLOWED`）。写前仍须预演确认、写后回读落回执。
5. **PL 专用监听窗口**：
   - 选 PL 身份后，若本机尚未起调试端口，直接调用 `fvtt-onboarding/scripts/fvtt-launch-chrome.ps1` 为玩家启动独立的 PL 调试 Chrome（`chrome-profile-pl`，不碰日常浏览器）；玩家直接在该窗口用玩家账号登录并游玩（避免双开互踢）。不索要/记录密码、不替玩家登录。
6. **默认不自动执行 + 持续跨轮监听**：
   - 任何动作必须由用户在看到方案后**当次明确同意**（如「执行 A」），才可运行 `fvtt-pl-execute.ps1 ... -Confirm`；且执行后**不自动过回合**（`advance=false`）。
   - 每次在玩家回合给出推荐后，**立刻在后台挂起带 `-SkipTurnKey "<battleId>:<round>:<index>:<tokenId>"` 的 `fvtt-pl-watch.ps1`**，这样即便玩家直接在 FVTT 手动操作并点结束回合而不告知助手，下一轮轮到玩家时也会自动唤醒！
7. **不确定就停**：`execute-turn` 返回非 `completed`（含多 op 中前置 op 已生效而后续被拒）→ 立刻停、记 `indeterminate`（exit 5）、**禁止重放**；同一份推荐只能执行一次。

## 1. 身份标记与配置

- 每次会话开头先问用户；`fvtt-onboarding/scripts/fvtt-mode.ps1 -Mode dm|pl` 把选择写进 `.fvtt-assistant.json`；环境变量 `FVTT_MODE=gm|pl` 可临时覆盖。
- **`mode=pl` 与 GM/副 DM 脚本严格互斥**：`mode=pl` 时所有 GM/副 DM 脚本硬拒绝；`mode=gm` 时 PL 脚本硬拒绝；`fvtt-check.ps1` 在 `mode=pl` 时若登录了 GM 账号直接判 **FAIL**。
- `fvtt-launch-chrome.ps1` 在 `mode=pl` 时会自动使用独立的 `chrome-profile-pl` 目录启动带 CDP 监听的专用 Chrome 窗口，供玩家登录玩家账号并直接在该窗口游玩。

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
| `fvtt-pl-status.ps1` | 只读状态：我是谁（gm=yes/no）、可访问的 Actor/token、战斗 R/index/active（按当前场景 active 战斗过滤）、是否我的回合、生命/法术位/职业资源/物品使用次数（`uses`，兼容 dnd5e 5.x）/专注、到存活目标的实测距离（`PL DIST`）；`-Actions` 列这些 token 的 execute-turn 动作；`-Full` 列场景 token；`-Json` 机读 |
| `fvtt-pl-actor.ps1` | 改卡：`-Action list|show|set`；支持世界 Actor（`-Actor`）与场景未链接合成棋子（`-Token <tokenId>` 或完整 `Scene.*.Token.*.Actor.*` UUID，避免误改原型卡）；`-Field <任意路径>` 完整展示字符串或 JSON；`-Set path=value` 或 `-PatchFile <json>` 写任意字段；默认预演，用户确认后 `-Apply` 写入并回读、落本地回执；`-Item <id|名>` 对物品做同样的事 |
| `fvtt-pl-watch.ps1` | 事件驱动只读监听：优先在 Foundry 页面内挂 `Hooks.on('updateCombat'/'deleteCombat'/'createCombat')` 毫秒级唤醒 + 45s 心跳续租（默认 `-TimeoutSec 3600`，30 分钟轮次仅 ~40 次 CLI 往返）；支持 `-SkipTurnKey` 跨轮监听；多人团战（≥3 人）监听到前一位行动时输出 `PL_ON_DECK` 并触发右下角现代桌面提醒卡与清亮铃声（`fvtt-pl-notify.ps1`，`-NoPopup` 可关；可切入 `-HighDensity` 5s 高频保底心跳）；轮到自己时也会弹翡翠绿桌面提醒卡 |
| `fvtt-pl-recommend.ps1` | 校验并登记推荐 `-File rec.json` 或 `-Json '<json>'` `[-TtlSec 900] [-RefreshActions]`：复用按 `battleId` 缓存的自己动作表（缺失自动强刷），省去重复 `battle-context` 往返；只在当前行动者属于我的回合；0HP/弹窗输出警告；落 `<stateDir>\pl\recommendations\r-*.json` |
| `fvtt-pl-execute.ps1` | `-RecId <id> -Option <A>` 校验计划（无 `-Confirm` → `NEEDS_CONFIRM`，exit 3；`-DryRun` → exit 0）；用户同意后 `-Confirm`：再次核对账号/回合/动作/目标（若有 0HP 或待处理弹窗会提醒）→ 逐 op `execute-turn --no-gm`（`advance=false`）→ 回读 HP/法术位/物品 uses → 回执 + 状态机（多 op 若已有前置 op 生效、后续 op 被拒，记 `indeterminate`/exit 5 禁止整份重放） |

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
- **严格写白名单（PowerShell + JS 双重拦截）**：`-Set` / `-PatchFile` **仅允许**自己拥有角色卡的 16 个叙事/传记/外貌文本字段（`system.details.biography.value/public`、`appearance`、`trait`、`ideal`、`bond`、`flaw`、`alignment`、`gender`、`eyes`、`height`、`faith`、`hair`、`skin`、`age`、`weight`）与物品描述（`-Item` 下仅 `system.description.value`），仅接受字符串（≤20000 字符）。任何试图修改 HP/AC/属性/法术位/资源/金币/等级/状态/效果/物品数量或伤害的请求都会在预演前直接报 `PL_FIELD_NOT_ALLOWED`！只读 `-Action show -Field` 仍允许查看自己拥有的角色卡任意字段。
- 回执在 `<stateDir>\pl\receipts\actor-*.json`，含原值/新值。要恢复原值：用同一路径把原值放回 `-Set/-PatchFile` 再走预演→确认→`-Apply` 即可。
- `PL SET-OK` 只表示已写入并回读一致。

## 5. 流程 B：战斗适度托管（监听 → 推荐 → 用户同意 → 一键执行）

### 5.1 开局 / 读状态
```powershell
pwsh -File "$s\fvtt-pl-status.ps1"                # 我是谁（gm=yes/no）、是否我的回合、我方 HP/资源
pwsh -File "$s\fvtt-pl-status.ps1" -Actions       # 额外列我的 token 可 execute-turn 的动作
```
看 `PL USER ... gm=...`、`PL BATTLE ...`、`PL TURN mine=yes|no`、`PL MY TOKENS`、`PL MY ACTORS`。`mine` 来自 Foundry 的 `isOwner`：非 GM 只看得到自己的 token；GM 账号下所有 token 的 `isOwner` 都为 true，所以会列全部——这符合 Foundry 权限，不用惊讶。

### 5.2 不是我的回合 / 给完本回合推荐后 → 挂事件驱动监听（后台 job）
```powershell
# 不是我的回合（默认 1 小时超时；Hooks.on 事件毫秒级唤醒 + 45s 心跳续租）：
pwsh -File "$s\fvtt-pl-watch.ps1" -BattleId <battleId> -TimeoutSec 3600
# 刚刚在我的回合给完推荐，在同一轮工具调用里立刻并行挂起等下一轮（防玩家手动操作后漏听）：
pwsh -File "$s\fvtt-pl-watch.ps1" -BattleId <battleId> -SkipTurnKey "<battleId>:<round>:<index>:<tokenId>" -TimeoutSec 3600
# 收到 PL_ON_DECK（前一位正在行动、快轮到你了）后：提醒玩家并切入高频保底监听：
pwsh -File "$s\fvtt-pl-watch.ps1" -BattleId <battleId> -SkipOnDeckKey "<onDeckKey>" -HighDensity -TimeoutSec 3600
```
- **提速与体验约定**：
  - 每次在玩家回合登记完推荐，**在同一轮工具调用中顺手并行挂起带 `-SkipTurnKey` 的 `fvtt-pl-watch.ps1`**（省掉额外一轮模型思考；推荐直接用 `-Json` 参数传入也可免写临时文件）。
  - 多人团战（≥3 名参战者）监听到前一位正在行动时，`watch.js` 会直接在玩家 Foundry 画面弹提示并退出返回 `PL_ON_DECK`；助手在对话里提醒「前一位正在行动，快该你了！」后立刻续挂 `-HighDensity -SkipOnDeckKey <onDeckKey>`，5 秒高频保底 + `Hooks.on` 毫秒级响应。
  - 若玩家在对话里回复「执行 A」→ 照常执行；若玩家直接在 FVTT 手动操作并结束回合 → 监听会自动越过本回合、等到下一轮再次轮到玩家时自动唤醒本会话！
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
- 失败分支：`PL_EXEC REJECTED`（exit 1，首个 op 即被拒/未生效，推荐记 `failed`）；`PL_EXEC STOP-INDETERMINATE`（exit 5，结果不确定或**多 op 中前置 op 已生效而后续 op 失败/被拒**，推荐记 `indeterminate`，**不要重放**，先重读状态并向用户说明）。`PL_EXEC CONSUMED`（exit 4，已执行过）也不要再放行。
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

## 8. 实测记录与边界
- **真机已验证（2026-12-19，Foundry 13.351 / dnd5e 5.3.3 / Midi-QOL 13.0.63 / arcanedesk-cli 0.3.1，非 GM 玩家账号）**：专用 PL 调试窗口拉起、`fvtt-check.ps1`、只读 `status`/`-Actions`/`-Full`（含 dnd5e 5.x `itemUses`、`PL DIST` 与防超游 `hp=hidden ac=hidden`）、`actor` 写数值白名单拦截（`PL_FIELD_NOT_ALLOWED`）、`recommend` 与 `EXPIRED` 拦截、`execute-turn --no-gm`（`advance=false` 实扣法术位且不泄敌方血量）、`-SkipTurnKey` 跨轮自动唤醒与 `PL_ENDED` 结束退出，全部真机跑通；离线回归 45+ 项全绿。
- **仍需注意**：非 GM 会话下对不属于自己的目标扣血/改状态取决于世界权限与 midi 配置；移动/寻路/模板放置/反应/死亡豁免需玩家手动操作；后台事件驱动监听依赖页面 `Hooks.on`，页面重载会自动重连但重载瞬间可能延迟 1–2 秒。

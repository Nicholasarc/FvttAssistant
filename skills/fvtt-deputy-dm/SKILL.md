---
name: fvtt-deputy-dm
description: 在 Foundry VTT（dnd5e 5.3.3 + midi-qol 13.0.63）里当战术副 DM 的总纲与 P0 工具：战斗账本（动作/附赠/反应/移动/传奇点/传奇抗性/巢穴/法术位）、轮外反应与传奇/神话/巢穴动作执行、多目标 AoE 豁免手动结算、状态→攻击掷骰模式修正、0HP/濒死处理、带预算与借机提示的移动、状态监听唤醒、手动结算模板库。当要进行副 DM 代操、查账本、用反应/传奇动作、结算 AoE/多目标豁免、处理 0HP/死亡豁免、移动 token、或排查“状态没生效/动作漏记”时使用。先读 fvtt-arcanedesk-local 与 fvtt-combat-dm。
---

# FVTT 副 DM 总纲（账本 · 轮外动作 · AoE · 状态 · 移动）

> 实测基线（2026-12-19）：Foundry 13.351 / dnd5e 5.3.3 / midi-qol 13.0.63 / arcanedesk-cli 0.3.1；其它版本以实际读取为准。
> 脚本在本 skill 的 `scripts\`（下用 `<s>` 指代）。数据落盘在配置的 ledgerDir（默认 `.fvtt-assistant/battles/<battleId>/ledger.json`）+ 世界内 Combat flag。连接配置见项目根 `.fvtt-assistant.json`。
> 通用战斗流程（读战况 → runner 执行 → watcher）见 `fvtt-combat-dm`；代操玩家卡规范见 `fvtt-combat-pc`；连接见 `fvtt-arcanedesk-local`。

## 0. 角色与红线

- 副 DM 只在 DM 给的授权内行动；规则终裁/剧情决定归 DM。
- 写世界前向 DM 展示摘要并取得**当次**确认；`--yes` 不等于用户确认。
- 一次不确定的写入（indeterminate / FOUNDRY_SDK_RUNTIME_INTERRUPTED）**禁止重放**；先回读对账。
- 只用专用调试 Chrome（配置的 cdpPort，独立 profile），不碰日常浏览器。

## 0.1 工作原则（优先于下面所有“手动”做法）

1. **FVTT 的自动化引擎是 midi-qol 工作流 + DAE + ActiveAuras / auraeffects + times-up 等已装模块**。优先走它们：用人也会用的接口（item/activity use、聊天卡/弹窗按钮、模板放置、ActiveEffect/aura、`slot/uses` 的 consumption），让 midi 自动掷骰、结算、扣资源、加特效。**不要绕过引擎自写结算**。
2. 只有引擎确实不支持的才手动补（如 unsupported contract、自指 rider）；补完把事件写进账本。手动脚本是兜底，不是默认路径。
3. **规则别凭记忆**：`pwsh -File <s>\fvtt-rules-lookup.ps1 -Keyword "掩护" [-Max 5] [-Full]`（可选）走本地「5E 不全书」搜索服务 `/api/search`（默认 `http://127.0.0.1:13000`，可用 `FVTT_RULES_URL` 覆盖；服务未起时可直接读 activity/item 数据、compendium 或规则书）。
4. **范围/射程**：midi-qol 自带范围校验（设置项 `ConfigSettings.rangeTarget` / `useTemplateRangedTargeting`；`"none"` = 未启用）。以实际读取 `game.settings.get("midi-qol","ConfigSettings")` 为准，别擅自改世界设置。CLI 的 `execute-turn` 自己也会返回 range 报错；`use-action` 超距时可能表现为弹窗或 `FOUNDRY_SDK_RUNTIME_INTERRUPTED`——先量距离。
5. **反应**：midi 有反应弹窗（`doReactions` / `reactionTimeout`）。多数情况由 DM 在弹窗上点更快；我仅在 DM 交办、且不会卡在弹窗时用 `fvtt-deputy-action.ps1 -Cost reaction`。别抢着替 DM 点反应。
6. **跨回合效果从简**：用一次性/手动结算（写事件），不追求全自动 duration/aura。
7. **状态/优势等优劣势优先用 DAE/midi ActiveEffect 表达**（例：`changes:[{key:"flags.midi-qol.advantage.attack.all",mode:0,value:"true"}]`）；写 effect/aura 用 `fvtt-active-effects` skill 的 `fvtt-effect.ps1` 与模板（含 `1Attack` 到期、ActiveAuras 光环）。`fvtt-deputy-action.ps1` 的简化自动模式只是没配置 effect 时的兜底。
8. **数据回填**：DM/玩家的操作都会走 midi，可在 `actor.flags["midi-qol"].actions` 等找到痕迹（action 可回填；若世界 `enforceBonusActions`/`enforceReactions` 未启用，bonus/reaction midi 不记录、仍靠账本）。定期 `fvtt-ledger.ps1 -Action reconcile`；同样要回读 `game.messages`（midi flags）与 actor 实际 HP/资源/状态来对账——账本只是补充层（传奇点/巢穴/抗性/移动/事件），不是唯一真相。
9. **AoE 模板**：用 `fvtt-deputy-template.ps1` 代码放模板（`-AtTokenId/-ToCol/-ToRow/-X/-Y`），midi 工作流负责放好后的自动结算；界面/视觉放模板、手动 `fvtt-deputy-aoe.ps1` 是兜底。

## 1. 统一 CLI（优先）与脚本一览（`<s>` = 本 skill 的 scripts 目录）

> **优先使用零依赖 Node 24/TS 薄 CLI `fvtt-dm`（或 `fvtt dm`）**：直连 CDP 单 WebSocket 复用、`Hooks.on` 事件驱动监听、原生 `Page.bringToFront`、自动同步本地账本镜像；原 `.ps1` 脚本全部保留兼容。
> 优劣势/光环等 ActiveEffect 的读写与模板见 `fvtt-active-effects` skill：`fvtt-dm effect`（或 `fvtt-effect.ps1`，校验 DAE `allValidSpecKeys`）+ `templates\`。**先写 effect 让 midi 算，别自己掷。**

| `fvtt-dm` 子命令（优先） | 兼容脚本 | 作用 |
|---|---|---|
| `fvtt-dm scene [show\|list\|capture] [--ascii]` | — | **战前/非战斗态**场景快照、0-based 可玩格网、已有 Token、墙体感知与截屏 |
| `fvtt-dm actors [list\|show] [--type\|--min-cr\|--max-cr]` | — | 紧凑角色/怪物目录（自动带 2024 XP 与 `!ANOMALY` 异常标记，禁全量拉 JSON） |
| `fvtt-dm token <list\|spawn\|update\|remove\|validate>` | — | 防呆批量布场（`getTokenDocument` 强绑 `actorId`、防重叠/越界、回读验收 + 回滚命令） |
| `fvtt-dm encounter budget` | — | 2024 DMG 遭遇 XP 预算、残血预警与怪群平衡校验 |
| `fvtt-dm journal <list\|create\|update\|delete>` | — | 仅 GM 可见日志管理（仅用户要求时创建） |
| `fvtt-dm ledger <show\|init\|spend\|record\|override\|sync\|journal\|reconcile>` | `fvtt-ledger.ps1` | 战斗账本（Combat flag + 本地镜像 + GM Journal） |
| `fvtt-dm action --token ... [--cost ...]` | `fvtt-deputy-action.ps1` | 沿 `use-action` 执行单个动作（**可轮外**：reaction / legendary / mythic / lair），成功后扣账、自动 `syncDefeated`；`--record-only` 纯记账 |
| `fvtt-dm template --token ... --item ...` | `fvtt-deputy-template.ps1` | placed-template 活动（Fireball 等 AoE）走 midi 工作流：CDP `bringToFront` + 代码放模板 → `processPlacedTemplates` → 自动结算 → 记账 |
| `fvtt-dm aoe --source ... --item ... --targets ...` | `fvtt-deputy-aoe.ps1` | 手动 AoE/多目标豁免兜底结算（掷豁免、applyDamage、发聊天卡、记账） |
| `fvtt-dm manual <damage\|heal\|temp\|set-hp\|consume\|condition\|deathsave\|chat>` | `fvtt-deputy-manual.ps1` | 手动结算模板 |
| `fvtt-dm move --token ... (--to-col --to-row \| --path-file)` | `fvtt-deputy-move.ps1` | 格路径移动：测距×地形倍率、速度预算校验、落位回读、借机攻击候选、`--disengage` / `--force` |
| `fvtt-dm watch --my-tokens ... [--standby]` | `fvtt-deputy-watch.ps1` | `Hooks.on` 事件驱动监听：轮到我方 token / midi 攻击命中我方（反应窗口）/ 新战斗待机 / 断连自动重连 |
| `fvtt-dm rules <keyword>` | `fvtt-rules-lookup.ps1` | 本地 5E 不全书规则速查 |
| （内置于 `cli/src/dm/browser/`） | `deputy-lib.js` / `deputy-common.ps1` | 页面端公共库 + PS 公共函数 |

配套改动（`fvtt-combat-dm/scripts`）：`fvtt-combat-runner.ps1` 现在在每次成功动作后读 `op.cost` 记动作经济、move 自动记移动距离、`bonus:"disengage"` 自动扣附赠（并把 flag 作用域改成 `world`）；`fvtt-battle-state.ps1` 只列当前战斗的 combatant token。

## 2. 战斗账本（核心）

### 存哪里

- 世界：`Combat.flags.world.deputyLedger`（`game.combat.getFlag("world","deputyLedger")`）。任何脚本一次 `debug-eval` 可取回。
- 本地镜像：每次调用 PS 脚本都会写 ledgerDir 下的 `<battleId>/ledger.json`（默认 `.fvtt-assistant/battles/`；世界记录删了还在）。
- 人类可读：`fvtt-ledger.ps1 -Action journal` 建/更新 GM Journal「【副DM】战斗账本 <battleId>」（仅 GM 可见，flag `world.deputyLedgerJournal`）。
- **注意**：不能用未注册的 module id 当 flag scope（`setFlag("fvtt-combat-dm",...)` 会抛 `Flag scope ... is not valid or not currently active`）；统一用 `"world"`。

### 结构（`deputy.ledger.v1`）

```
{ battleId, sceneId, createdAt, updatedAt, round, turnIndex, events[], combatants{ <tokenId>: { name, max{action,bonus,reaction,movementFt,legendary,lair,legendaryResistance}, state{actionUsed,bonusUsed,reactionUsed,movementUsedFt,legendaryUsed,lrUsed,lairRound,lairUsed,turnKey} } } }
```

- **max 自动推导**（`D.deriveMax`）：`action/bonus/reaction=1`；`movementFt=actor.system.attributes.movement.walk`；`legendary` 读条目描述 `Legendary Action Uses: N`（失败则若有 legendary 活动默认 3，可在 overrides 覆盖）；`lair` 若有 activation.type==="lair" 的 activity → 1；`legendaryResistance` 读 item uses.max 或 uses.label/条目名里的 `N/Day`（如 "5/Day" 标签）；`lair`/`legendary` 无则 0（不能用）。
- **刷新规则**（`autoRefresh`）：每次读账本时，若当前 combatant 的 `round:turnIndex` 与 `turnKey` 不同 → 重置该角色的 actionUsed/bonusUsed/reactionUsed/movementUsedFt/legendaryUsed。**反应/传奇点在本人回合开始时刷新**；legendaryResistance 不按轮重置（按日/休整层面，需手动 override/记录）；lair 每次 `spend` 检查 `lairRound !== round` 自动归零。
- `overrides` 文件（JSON）：`{"<tokenId>": {"legendary": 3, "lair": 1, "legendaryResistance": 5, "movementFt": 60}}` → `-Action init|override -OverridesFile file`。

### 命令

```powershell
$s = '<本 skill 的 scripts 目录>'
# 开战：建账本（读 overrides 可省）
pwsh -File "$s\fvtt-ledger.ps1" -Action init [-OverridesFile <stateDir>\overrides.json]
# 查账（紧凑）
pwsh -File "$s\fvtt-ledger.ps1" -Action show
# 扣预算 / 只记事件 / 改预算 / NPC 0HP 同步 defeated / 写 Journal
pwsh -File "$s\fvtt-ledger.ps1" -Action spend -TokenId <id> -Kind reaction|legendary|lair|action|bonus|legendaryResistance|movement -Amount 1 -Label "..." -Detail "..."
pwsh -File "$s\fvtt-ledger.ps1" -Action record -TokenId <id> -Kind manual -Label "..." -Detail "..."
pwsh -File "$s\fvtt-ledger.ps1" -Action override -OverridesFile <json>
pwsh -File "$s\fvtt-ledger.ps1" -Action sync
pwsh -File "$s\fvtt-ledger.ps1" -Action journal
pwsh -File "$s\fvtt-ledger.ps1" -Action reconcile   # 从 midi 标志回填 action/bonus/reaction（补高不补低）
```

- **回填（reconcile）**：DM/玩家在 UI 里操作后，midi 会把 "action" 记在 `actor.flags["midi-qol"].actions.action`；`reconcile` 能把 action 补进账本。若世界 `enforceBonusActions`/`enforceReactions` 为 `"none"`，`setBonusActionUsed`/`setReactionUsed` 会提前 return、`hasUsed*` 恒为 false → bonus/reaction 仍以账本为准（除非 DM 打开 enforce）。`reconcile` 补高不补低。

- `spend` 超预算会抛 `BUDGET_EXCEEDED`（不改账本）；`-Force` 才放行。
- 输出示例：`<name> [<tokenId>] act=0/1 bon=0/1 rea=1/1 move=0/60ft leg=2/3 lr=0/5 lair=-`。

## 3. 轮外动作：反应 / 传奇 / 神话 / 巢穴 / 传奇抗性

**实测可用**：`use-action` 可以给**非当前回合**的角色执行 activity（不要求轮到它）。`fvtt-deputy-action.ps1` 封装了它。

```powershell
# 传奇/神话动作（神话动作扣传奇点：-Cost legendary）
pwsh -File "$s\fvtt-deputy-action.ps1" -TokenId <怪token> -ItemName "Hurl Through Avernus" -Targets <目标id> -Cost legendary -CostAmount 2 -Label "Hurl Through Avernus"
# 反应动作（-Cost reaction 扣该角色反应，1/回合）
pwsh -File "$s\fvtt-deputy-action.ps1" -TokenId <角色token> -ItemName "Hellish Rebuke" -Targets <目标id> -Cost reaction -SpellLevel 3 -Label "Hellish Rebuke"
# 传奇抗性：无可自动化的 activity → RecordOnly 纯记账（记一次 lr；建议同时在聊天/日志说明豁免改为成功）
pwsh -File "$s\fvtt-deputy-action.ps1" -TokenId <怪token> -Cost legendaryResistance -Label "传奇抗性：豁免改为成功" -Detail "..."
# 巢穴动作（无 contract 的手动效果）同样 RecordOnly：
pwsh -File "$s\fvtt-deputy-action.ps1" -TokenId <怪token> -Cost lair -Label "巢穴动作：xxx" -RecordOnly -Detail "..."
```

行为：
- 解析 itemName/itemId/activityId/activityKind（`attack/save/utility/damage/...`）→ 唯一命中才执行；多个候选列出来要加 `-ActivityKind` 或 `-ActivityId`。
- **会先读 `token-actions` 的 inputContract**：`placed-template` / `wait-for-human` 直接 REFUSED（不要用 use-action/execute-turn 跑模板活动，见 §4）；`unsupported` 也拒绝（改手动 + `-RecordOnly`）。
- 预算预检（不扣）→ use-action → `data.status === "completed"` 才 `D.spend` + 记 event（kind=预算种类 / label / detail / after）；`indeterminate|partial` 记一条 indeterminate 事件并 exit 5（**禁止重放**）；`no-workflow` 等非 completed 不扣账（exit 1）。
- 典型失败：`no-workflow` 多半是资源用尽（先查 item uses / spell slots / 条件；用前回读）；`use-action` 超距/超触及可能表现为 `FOUNDRY_SDK_RUNTIME_INTERRUPTED`——先量距离，不要重放。
- 反应窗口监听：`fvtt-deputy-watch.ps1 -BattleId <id> -MyTokenIds <id1,id2> -TimeoutSec 1800 -IntervalMs 2500` 挂成后台 job。输出：`WATCH_MY_TURN round= index= token= name=` / `WATCH_TRIGGER type=attack speaker=... targets=... isHit=... msg=...`（有新 midi 攻击/伤害消息打到我的 token → 可能触发反应/专注豁免）/ `WATCH_ENDED` / `WATCH_BATTLE_CHANGED` / `WATCH_TIMEOUT`。醒来后**先重读 state/账本再动**。

## 4. AoE / 多目标豁免（优先 midi 模板工作流；手动脚本只是兜底）

**优先路径**：带模板的 activity（Fireball 等）走 midi-qol 工作流自动逐个目标掷豁免/伤害/applyDamage/扣资源。**2026-12-19 已跑通整条链：用 `fvtt-deputy-template.ps1`（见下）**；手动 `fvtt-deputy-aoe.ps1` 仍是兜底。

```powershell
# 代码放模板 + 让 midi 自己结算（-AtTokenId 目标token 中心 / -ToCol/-ToRow 0-based 格中心 / -X -Y 像素 / 不传=施法者中心）
pwsh -File "$s\fvtt-deputy-template.ps1" -TokenId <施法者> -ItemName "Fireball" -AtTokenId <目标token> [-Direction 0] [-Cost action] [-DryRun]
```

**实测结论（2026-12-19）**：
- CLI 的 `execute-turn` / `use-action` 直跑 `placed-template / wait-for-human` 的 activity 仍会停在 `WorkflowState_AwaitTemplate` → 超时 `indeterminate`。**不要用 CLI 直跑这类 activity**（脚本内部另走 completeActivityUse）。
- `fvtt-deputy-template.ps1` 做的事：`act.use({ create:{measuredTemplate:false}, midiOptions:{ workflowOptions:{ targetConfirmation:"never", autoRollAttack:true, autoRollDamage:"always", fastForwardAttack:true, fastForwardDamage:true, forceCompletion:true } } }, { configure:false }, {})`（**直接调 activity.use，不用 `MidiQOL.completeActivityUse`**：后者有 90 秒 `maxWait`，超时会 `updateUserTargets(旧值)` 把目标清空 → 之后 `WaitForSaves` 读到空 targets →「No targets to save」不扣血）→ 等卡片/workflow 出现在 `AwaitTemplate` → `AbilityTemplate.fromActivity(wf.activity,{x,y,direction})` → `scene.createEmbeddedDocuments("MeasuredTemplate", previews.map(pv=>pv.document.toObject()))` → `await wf.processPlacedTemplates(tdocs, wf.activity)` → 等 `Completed`（脚本自己掷豁免/伤害/applyDamage/扣法术位）→ 记账本。
- 三个必带项（漏了会挂）：**`create.measuredTemplate=false`**（否则 dnd5e 原生交互预览挂住、workflow 都不建立）；**第三参 `{configure:false}`**（否则弹 MidiActivityUsageDialog 等人点）；**`autoRollDamage:"always"` + `fastForwardDamage:true`**（缺了停在 `WaitForDamageRoll`/弹伤害配置窗）。`autoRollAttack`/`fastForwardAttack` 同理。
- 页面在后台时 Chrome 会节流 setTimeout（`document.hidden=true`；实测 10ms timer→299ms）。**先 `arcanedesk-cli --port <port> --profile foundry --target-url <url> bring-front`**（`fvtt-deputy-template.ps1` 已自动调；CLI 有现成的 bring-front 命令）。实测：**前台整条 Fireball 链 5.4 秒**（`TimeoutMs 90000` 绰绰有余）；后台时同一链拖到 1–2 分钟，还会撞 `MidiQOL.completeActivityUse` 的 90 秒 maxWait。脚本把轮询放 PowerShell 侧（每次 debug-eval 只做一小步马上返回）；**别在单个 debug-eval 里写长 sleep 轮询**（会 `ERR_CDP_COMMAND_TIMEOUT`）。
- 实测结果：Fireball 20ft 球放 (225,225)，10ft 内两个哥布林按豁免结算 10→0、10→0（各半伤/全伤），30ft 外的目标不在 targets；法术位 2→1；账本扣 action；workflow `Completed`。**模板文档会留在场景里**（`autoRemoveInstantaneousTemplate=false`）→ 需要时结束后 `t.delete()`。
- 目标选择走 midi `computeTargetsFromTemplates`（`autoTarget=wallsBlock`），其 `isTokenInside` 读 **placeable 的 `token.x`**：**新建临时 unlinked token 常见 `placeable.x=0`（`center` 却正确）→ 会把场景所有 token 都算进范围**。正式用场景已有 token（placeable.x 正确）；测试新 token 时先 `canvas.tokens.get(id).position.set(doc.x, doc.y)` 同步。
- 模板放施法者脚边时施法者自己也会进 targets（`AoETargetType=any`）；`-AtTokenId/-X/-Y` 选位自己控制。
- 误触/放弃时清理：`await MidiQOL.Workflow.removeWorkflow("ChatMessage.<itemCardId>")`；删多余模板 `t.delete()`；回读 HP/资源/法术位。
- 有的 save activity 是 `selected-targets / immediate`（不经过模板），可走 `fvtt-deputy-action.ps1` 让 midi 结算；伤害类型为空时仍需 `-DamageType` 手动。手动 `fvtt-deputy-aoe.ps1` 仍是兜底（不吃优劣势 effect、需 DM 裁定）。

```powershell
# 自动从 activity 读 DC/豁免属性/伤害骰/类型/onSave
pwsh -File "$s\fvtt-deputy-aoe.ps1" -SourceTokenId <施法者> -ItemName "Fireball" -Targets "<id1>,<id2>" -Cost action
# 类型为空（如 Chromatic Flames 的“任选类型”）或要覆盖：
pwsh -File "$s\fvtt-deputy-aoe.ps1" -SourceTokenId <id> -ItemName "<AoE 法术名>" -Targets "<id1>,<id2>" -DamageType fire -DC 27 -SaveAbility dex -HalfOnSave -Cost action
# 只读预检（不掷骰不写）
... -DryRun
```

流程（`fvtt-deputy-aoe.ps1`）：读 item 的 live save activity：`saveAbility = [...save.ability][0]`、`dc = save.dc.value`、`damage.parts` 组合公式（bonus 非纯数字会要求 `-Damage`）、types 为空要 `-DamageType`、`damage.onSave==="half"` 或 `-HalfOnSave`。→ 预算预检（`-Cost`）→ 伤害掷骰一次（全目标共用）→ 每目标 `new Roll("1d20+@mod",{mod: actor.system.abilities[ab].save.value})` → `total>=dc` 成功 → `Math.floor(total/2)` 或 0 → `await actor.applyDamage([{value, type}])`（走系统抗性/免疫/临时HP）→ 回读 HP → 发聊天卡（含每目标 d20/总值/DC/结果/伤害/HP）→ 账本 `aoe-save` 事件 + 扣 `-Cost`。
- **不使用** midi 的豁免/模板自动化，所以状态带来的豁免优劣势不会自动计入（需要 DM 手动修正或改脚本参数）；攻击端/豁免端的优劣势优先用 effect 表达（见 `fvtt-active-effects` skill），`fvtt-deputy-action.ps1` 里的状态判定只是兜底。
- `-Targets` 可空格分隔或逗号分隔（脚本会 split 逗号）。

## 5. 状态效果自动化（实测事实 + 修正）

> 校正：优势/劣势/抗性等优先用 **DAE / midi effect flags**（如 `flags.midi-qol.advantage.attack.all`、`flags.midi-qol.disadvantage.save.dex`）或 aura/ActiveAuras 效果表达，让 midi 自己算——写 effect/aura 用 `fvtt-active-effects` skill（`fvtt-effect.ps1` + templates）；下面的简化自动攻击模式只是没配置 effect 时的兜底。

- 用 `actor.toggleStatusEffect(id,{active:true})` 或 CLI `apply-token-state` 给**非免疫**目标加状态可生效（回读 `actor.statuses` 与 turn-context `combatant.conditions` 确认）。
- **对免疫状态无效/被清掉**：若 actor 的 `traits.ci` 免疫该状态，加 poisoned 可能返回 effect 但回读 statuses/effects 为空。这是正确行为，别当 bug。
- **重要限制（实测）**：仅把状态挂在 actor 上，**midi-qol 13.0.63 不会自动把 poisoned 算成攻击劣势**（实测攻击卡 `advantageMode=0`、单 d20）——除非配置了对应的 effect。想让规则生效可**显式传 `attackRollMode`**（`use-action` 的 top-level 参数；实测 `"disadvantage"` → `advantageMode=-1`、`2d20dis`、弃一枚）或写 DAE/midi effect flags。
- 因此 `fvtt-deputy-action.ps1` 对 attack activity 默认做简化状态判定并自动传 `attackRollMode`（`-NoAutoAttackMode` 关；`-AttackRollMode normal|advantage|disadvantage` 可强制覆盖）：
  - 攻方劣势：poisoned / blinded / restrained / prone（攻方）。
  - 攻方不能行动警告：paralyzed / stunned / unconscious / incapacitated（只警告，不阻止；请人工判断是否跳过回合）。
  - 目标给优势：blinded / paralyzed / petrified / restrained / stunned / unconscious；prone 且距离≤5ft。
  - 目标给劣势：prone 且距离>5ft。
  - 优势与劣势同时存在 → 互相抵消（normal）。
  - 这只是常用集合的简化实现；**未覆蓋**：invisible、frightened(看源)、exhaustion、grappled、躲藏/目盲来源、特殊光环/专长、远程与近战距离精细判定等。遇到就显式 `-AttackRollMode` 或让 DM 裁。
- 豁免上的优劣势（如 restrained 对 DEX 豁免劣势）AoE 手动脚本未自动计；需要 DM 手动或后续扩展。
- 常用状态施加：`fvtt-deputy-manual.ps1 -Mode condition -TokenId <id> -Add poisoned,prone -Remove prone`（会写账本 `manual-condition`）。

## 6. 0 HP / 濒死 / defeated

- 实测：`applyDamage` 打到 0 HP 时，NPC 的 combatant `defeated` 不一定自动变 true（案例里 HP0 仍留先攻表、被 watcher 误触发）。**用 `fvtt-ledger.ps1 -Action sync`**：对 `actor.type==="npc"` 且 HP≤0 的 combatant 设 `defeated=true`（玩家角色不改）。`fvtt-deputy-action.ps1` 与 `fvtt-deputy-template.ps1` 成功结算后**自动**调用 `D.syncDefeated` 并记 `defeat-sync` 事件（2026-12-19 加，见 §10）；也可随时手动 `fvtt-ledger.ps1 -Action sync`（`reconcile` 仍手动跑）。
- runner 仅对 HP≤0 的 **NPC** 且双方仍有存活战力时自动 `SKIP[...] -> next-turn`；遇到 HP≤0 的玩家角色（`character`）会由 Guard 抛 `CHECK_DEATH_SAVE` 暂停处理死亡豁免。watcher 在 HP0 仍可能触发 → 醒来先读 state 判断。
- 玩家 0 HP：不要擅自判死。`fvtt-deputy-manual.ps1 -Mode deathsave -TokenId <id>` 调原生 `actor.rollDeathSave({})`：实测返回并把 `system.attributes.death.failure` 0→1、聊天卡由系统发出；回读 HP/death 状态并记 `manual-deathsave` 事件。死亡豁免的规则效果（20 回 1 HP、3 成功稳定、3 失败死亡）由原生方法处理。
- 谨慎：`-Mode set-hp -Amount 0` 只是直接写 HP，不会自动加状态/触发死亡流程；测 death save 用测试 token 的 data，不碰玩家真卡。

## 7. 移动（预算 / 地形 / 借机 / Disengage）

```powershell
# 目标格用 token 左上角所在格索引（与 fvtt-battle-state 的 (col,row) 一致，0-based）
pwsh -File "$s\fvtt-deputy-move.ps1" -TokenId <id> -ToCol 14 -ToRow 15 [-DryRun]
pwsh -File "$s\fvtt-deputy-move.ps1" -TokenId <id> -Path '[[12,10],[12,11],[13,12]]'   # 路径点最后一个是终点
# 困难地形 ×2、速度覆盖、威胁半径、附赠撤离、强制超速
... -TerrainMultiplier 2 | -SpeedFt 60 | -ThreatFt 10 | -Disengage | -Force
```

- 距离：`canvas.grid.measurePath` 中心到中心逐段；总成本 = 距离 × TerrainMultiplier（round 2 位）。目标 px：`x=col*gs, y=row*gs`；更新 `scene.updateEmbeddedDocuments("Token",[{_id,x,y}])` 并轮询回读；输出实际落位与 `moved`。4×4 等大 token 曾出现坐标语义偏移（旧 runner 直接传 px 的坑），此脚本按格→px 并回读实际中心、按实际中心算成本。
- 预算：取账本 `max.movementFt`（或 `-SpeedFt`），`state.movementUsedFt` 累计；超预算默认拒绝（零写入）；`-Force` 放行并记 `[OVERRUN]`。
- 借机攻击：对每个敌对（disposition 不同且非 0）、HP>0 的其他 token，检查移动的每一段：起点在 `ThreatFt`（默认 5）内、段末出去 → `OA-CANDIDATE <name> (<id>) dist a->b ft reactionAvailable=<bool>`（reactionAvailable 来自账本 reactionUsed<max）。`-Disengage` 时先查/扣附赠 1 次并跳过 OA 列。不自动执行借机——由 DM 决定后用 `fvtt-deputy-action.ps1 -Cost reaction`。
- 困难地形/墙/LOS：取决于场景是否有墙/瓦片数据；本脚本**不做寻路/避障/掩体/LOS**；`-TerrainMultiplier` 由 DM 按地图指定。地形混合请拆段多次调用（每次都记账）。速度类型（飞/游/爬）不自动取，按需要 `-SpeedFt`。
- 实测：基本移动、路径预算与 OA 候选（DryRun）已跑通；`-Disengage` 实扣附赠已实测（2026-12-19：bon=0/1→1/1 持久化 + `disengage` 事件；发现原脚本 spend 后未 `D.save` 就被 `D.load` 重读覆盖 → 已修）。`-Force` 超速放行已实测（前台页）：30ft 预算走 35ft → `moved=True`、`budget 35/30`、输出 `OVERRUN`、账本事件 `[move] … [OVERRUN]`。首次使用请先 `-DryRun` 核对。

## 8. 手动结算模板（`fvtt-deputy-manual.ps1`）

```powershell
- 纯伤害（走 applyDamage，吃抗性/免疫/临时HP）: -Mode damage -TokenId <id> -Formula "2d8" -DamageType radiant -Label "至圣斩伤害"
- 治疗（到上限截断）: -Mode heal -TokenId <id> -Amount 25 -Label "圣疗"
- 临时 HP / 直接设 HP: -Mode temp -TokenId <id> -Amount 10 | -Mode set-hp -TokenId <id> -Amount 0
- 消耗法术位: -Mode consume -TokenId <id> -Resource spell1 -Amount 1   (路径 system.spells.<key>.value)
- 消耗物品 uses: -Mode consume -TokenId <id> -ItemName "圣疗" -Amount 1
- 状态: -Mode condition -TokenId <id> -Add poisoned -Remove prone
- 死亡豁免: -Mode deathsave -TokenId <id>
- 发言/战报: -Mode chat -TokenId <id> -Text "..."
```

- 每个模式都回读状态并写账本事件（`manual-<mode>`）；不消耗预算（需要扣动作/附赠/传奇请另用 ledger spend 或 action 脚本 `-Cost`）。
- 已验证的模板化场景：
  - **自指 rider（至圣斩式）**：`damage`（2d8 radiant）+ `consume -Resource spell1 -Amount 1` + `chat`。原案例：Roll → `targetActor.applyDamage([{value,type:"radiant"}])` → 扣 spell1 → ChatMessage；新脚本即此路径。
  - **圣疗/附赠治疗**：`heal -Amount 25` + `ledger -Action spend -Kind bonus`。
  - **升环**：`fvtt-deputy-action.ps1` / runner 的 `input.spellLevel` 走 midi 自动消耗；手动 AoE 兜底脚本不会自动扣法术位，需自己 `consume`。
- 手动脚本**不**触发 midi 的 onUse 宏/动画/效果附加；复杂特效仍需 `debug-eval` 或走有 contract 的 activity。

## 9. 战斗内循环（副 DM runbook）

1. **开局**：`fvtt-ledger.ps1 -Action init`（可选 overrides）→ `fvtt-battle-state.ps1` 读战况；确认 battleId/tokenId/交战准则（建议在本地写下：接管 token、目标优先级、资源策略、撤退条件、禁止事项、确认方式）。
2. **轮到我的怪**：读 state → 想 3–5 句（变化/2–3 选项/选择理由）→ 用 runner 计划（每个成功动作的 op 加 `cost`：`action|bonus`；多段攻击只在第一段标 `cost`；移动可用 runner 的 `move` op 自动记账，或单独 `fvtt-deputy-move.ps1`）→ 执行 → 读回 → 报告。
3. **不是我的回合**：挂 `fvtt-deputy-watch.ps1`（`-MyTokenIds` 为我的怪）→ 醒来重读 state/账本 → 若 `WATCH_TRIGGER` 是打到我方 token 的 midi 消息：判断是否有反应（如 Hellish Rebuke / Shield）；用 `fvtt-deputy-action.ps1 -Cost reaction` 执行；若只是需要专注豁免/伤害则读回并记账。
4. **轮外传奇/巢穴**：在别人回合后按 DM 授权用 `fvtt-deputy-action.ps1 -Cost legendary`（神话动作同样扣传奇点）；不可自动化的用 `-RecordOnly -Cost legendary|lair|legendaryResistance` 记账并报告。
5. **清理**：战斗结束看 `turn-context` ended；`fvtt-ledger.ps1 -Action journal` 留可读战报；测试数据（临时 token/战斗/journal/聊天）按需删除。

## 10. 验证记录与本地资料

- 本包**不携带**任何特定世界/战役的对局记录、token id、截图或账号信息；请把实测记录放在你自己的本地笔记（不要写回可分发的 skill）。
- 通用结论（已由作者实测）：账本 init/spend/预算拒绝/override/Journal/sync defeated；`use-action` 轮外 reaction/legendary/mythic 走通并扣账；多目标豁免手动结算脚本；`attackRollMode` 显式传参生效；移动与 OA 候选 DryRun；`WATCH_TRIGGER` 触发；`execute-turn` 直跑模板会停在 `AwaitTemplate`；`reconcile` 回填 action flag。
- 未验证/边界：真实巢穴动作怪物（仅 override 模拟账本逻辑）；multiclass 法术位/多动作；专注自动断裂/受伤体质豁免（靠 DM/回读）；invisible 等复杂状态；地形/寻路/掩体/LOS；其它系统的模板活动；A5E/4e。
- 2026-12-19 补充实测（记录见 `运维\案例\20261219-技能组补缺-实测记录.md`）：`fvtt-deputy-template.ps1` 全链路跑通（Fireball → AwaitTemplate → 代码放模板 → 豁免/伤害/扣血 → Completed；**前台页 5.4s**）；`disadvantage-attack.json` 攻击劣势生效（advantageMode=-1、2d20dis）；`disadvantage-save-dex.json` 敏捷豁免劣势生效（saveRolls: `2d20dis + 2`，[13,6] 弃 13、total 8）；`-Disengage` 扣附赠持久化、`-Force` 超速放行（35/30ft OVERRUN）均已实测。0HP `defeated` 自动同步已接入 action/template 脚本。
- 版本敏感：本文的命令/字段以 Foundry 13.351 / dnd5e 5.3.3 / midi-qol 13.0.63 / arcanedesk-cli 0.3.1 为准；换版本先做只读探测。

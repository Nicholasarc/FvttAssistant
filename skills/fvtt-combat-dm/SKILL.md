---
name: fvtt-combat-dm
description: 在 Foundry VTT（dnd5e + Midi-QOL）里协助战斗的通用流程与怪物/NPC 代操：读战况、每次行动前先思考、把决定落成 ops 执行、在不是自己的回合时监听唤醒。代操玩家角色模板另见 fvtt-combat-pc。
---

# FVTT 战斗代操（通用）

> **PL（玩家）身份**：如果本次会话用户选的是 PL（`mode=pl`），严禁使用本 skill——改用 `fvtt-pl-mode`（`deputy-common.ps1` 会在 `mode=pl` 时直接硬拦截 `PL_MODE_BLOCKED`，防止玩家越权）。

## 适用
用户交办 FVTT dnd5e 战斗，由 agent 代操指定的 token。本 skill 管**通用流程与怪物/NPC 模板**；代操玩家角色模板（character）另读 `fvtt-combat-pc`。用户的指令是**目标**，不是规则表。
连接硬规则先读 `fvtt-arcanedesk-local`。
**副 DM 总纲先读 `fvtt-deputy-dm`**：战斗账本（动作/附赠/反应/移动/传奇点/传奇抗性/巢穴）、轮外 reaction/legendary/mythic 执行（`fvtt-deputy-action.ps1`）、AoE 模板走 `fvtt-deputy-template.ps1`（代码放模板 + midi 工作流自动结算；手动 `fvtt-deputy-aoe.ps1` 兜底）、状态→攻击掷骰模式、0HP/死亡豁免、带预算的移动（`fvtt-deputy-move.ps1`）、`fvtt-deputy-watch.ps1` 监听。本 skill 的流程以它为准。

## 环境与统一 CLI（v0.6.0 优先）
- **优先使用统一 Node 24/TS 薄 CLI**：`fvtt-dm`（或 `fvtt dm`；免 PATH 兜底：`node <s>\fvtt-dm.mjs`），直连 CDP 单 WebSocket 复用、零临时 `.js` 文件、`Hooks.on` 事件驱动唤醒。原有 `fvtt-*.ps1` 脚本全部保留兼容。
- 身份切换：`fvtt mode`（交互菜单）或 `fvtt mode dm` / `fvtt mode pl`。`mode=pl` 或非 GM 账号时 `fvtt-dm` 硬拒绝（`PL_MODE_BLOCKED` / `DM_REQUIRES_GM`）。
- 常用命令对照：
  - 备团/快速布场（非战斗态）：`fvtt-dm scene [--ascii]`、`fvtt-dm actors`、`fvtt-dm encounter budget`、`fvtt-dm token spawn|update|remove|validate`、`fvtt-dm journal`（详见 `fvtt-encounter-design`）
  - 会话体检/全生命周期：`fvtt-dm session audit|snapshot|options|start|watch|collect|stop|finish|report|reset`（原 `fvtt-session.ps1`）
  - 战况/动作速查：`fvtt-dm state [--quick|--all-distances|--full|--list-actions]`、`fvtt-dm actions`、`fvtt-dm uses`
  - 批处理执行器：`fvtt-dm run --file <plan.json> [--dry-run] [--skip-guard] [--ignore-dialogs]`（原 `fvtt-combat-runner.ps1`）
  - 事件驱动监听：`fvtt-dm watch --battle-id <id> --my-tokens id1,id2 [--standby] [--no-triggers]`（合并升级原 `fvtt-goblin-watch.ps1` / `fvtt-deputy-watch.ps1`）
- 连接参数来自项目根 `.fvtt-assistant.json`（字段见 config.example.json）。状态文件在配置的 stateDir（默认 `.fvtt-assistant/state`）：`battle-tags.json` 标签表、`plan-*.json` 计划。
- 沙箱若报 node 命名管道拒绝 → 用更宽权限跑一次，别反复重试。
- `tabs`/`doctor` 输出很大，开战直接跑 `fvtt-dm state` 或 `fvtt-dm session audit`；失败再看。

## 每次 GO 的流程
0. **开战前会话体检与生命周期（`fvtt-session.ps1`）**：
   - 开战前先跑只读体检：`pwsh -File <s>\fvtt-session.ps1 -Mode Audit`（可加 `-TokenIds 'id1,id2'` 限定名单），核对 `world`/`sceneId`/残留 `encounters`/打开中的 `dialogs` 以及每张卡的 `checks`（`LINKED`/`CHECK_DEATH`/`ZERO_HP`/`CHECK_ADVANTAGE` 集群战术/`CHECK_DAMAGE` 缺伤害公式/`CHECK_TYPE` 缺伤害类型——**只报告、不自动改卡**）。
   - 遇旧遭遇先停下核对，禁止自动批量删遭遇；需要保存摘要用 `-Mode Snapshot`；无遭遇时把沙盒独立玩家棋子（unlinked character）还原原卡用 `-Mode Reset -TokenIds ... -WorldId W -SceneId S -Apply`（会丢弃该棋子独有装备与状态）。
   - 新开战斗（需用户当次确认）：`fvtt-session.ps1 -Mode Start -WorldId W -SceneId S -TokenIds 'id1,id2' -Apply`（默认允许真实跑团的链接原卡 PC；沙盒测试如需强制全 unlinked 加 `-RequireUnlinked`）。
   - 开战后挂页面事件观察器：`fvtt-session.ps1 -Mode Watch -BattleId B -WorldId W -SceneId S`；每轮或中断后用 `-Mode Collect` 采集到 `<ledgerDir>\<battleId>\events.jsonl`（与原 `ledger.json` 隔离；每场最多缓存 1500 条，刷新页面前先 Collect，重载后重挂 Watch 并标注缺口）。
   - 战后收尾：仅停监听用 `-Mode Stop`；获准清空本场追踪器用 `-Mode Finish ... -Apply`（只删指定 Combat，保留棋子与聊天）；离线生成战报用 `-Mode Report -BattleId B`（写 `summary.json`，只统计观察期净生命变化与工作流次数，不强行归因）。
1. **读 state**：`pwsh -File <s>\fvtt-battle-state.ps1 [-Quick] [-AllDistances] [-Full]`
   - 默认只测当前行动者到存活目标的距离（大幅减少大场面 `measurePath` 调用）；查全量两两距离用 `-AllDistances` 或 `-Full`；跳过 `turn-context` 用 `-Quick`；目标初筛也可用 `fvtt-session.ps1 -Mode Options -BattleId <id>`（中心距离仅作初筛，仍需核对视线/掩体/地形/反应）。
   - 换战斗/新 token → 更新 stateDir 下的 `battle-tags.json`（tokenId→短名）。
2. **取 actionId**（新战斗或新 token 时）：`pwsh -File <s>\fvtt-battle-actions.ps1`（默认 attack/save，`-All` 全 kind）。
   - `execute-turn` 用 battle-context `combatants[].actions[].id`（`a2_...`）。**`token-actions` 的 `actionKey` 不是 actionId**；每个 token 的 actionId 不同，别自己算。
3. **适度思考**（下节）。
4. **写计划** `.tmp\plan-*.json` → `pwsh -File <s>\fvtt-combat-runner.ps1 -PlanFile <file>` 一次跑完（可多 token、每只独立 ops）。`-DryRun` 只校验不写。
5. **不是我的回合**：把 `fvtt-goblin-watch.ps1` 挂成 pwsh 后台 job（`-BattleId <id> -MyTokenIds id1,id2 -TimeoutSec 1800 -IntervalMs 2000`），本轮回复结束。job 完成会唤醒本会话，**先重读 state 再行动**。输出：`WATCH_GOBLIN round= index= token=` / `WATCH_ENDED` / `WATCH_BATTLE_CHANGED`（战斗被清除）。
6. 战斗结束（turn-context `battleId:null, ended:true`）→ 不挂监听，汇报终局。

## 每回合适度思考（默认，别省）
- **看**：读 state，和上一轮做 diff：谁掉血、谁移动、谁倒下、状态变化、可用动作、距离。也看对手上一轮做了什么。
- **想**：3~5 句——局势关键变化；2~3 个可行选项及代价/风险（借机、远程劣势、站位、资源）；选哪个、为什么、本回合目的。
- **做**：把选择落成每只 token 的 ops。
- **核**：骰值、命中/伤害、HP 变化是否符合预期；异常或意外停下说明。
- 别拿固定 policy 代替判断，别无脑重复上一轮，别只报骰子不说依据。度：3~5 句、2~3 选项足够。有时间压力就一句“局势→选择→理由”。

## 计划 JSON（runner v2）
```json
{
  "battleId": "<battleId>",
  "steps": [
    { "tag": "TAG", "tokenId": "<tokenId>", "advance": true,
      "ops": [
        { "move": [2100, 2100] },
        { "actionId": "a2_...", "targetTokenIds": ["<tokenId>"] },
        { "actions": [ { "actionId": "a2_...", "targetTokenIds": ["<tokenId>"] } ] },
        { "bonus": "disengage" }
      ] }
  ]
}
```
- `ops` 顺序执行；`move` 是 token 左上角像素（格 size 见 state 的网格约定），可任意穿插。
- **账本集成与前置 Guard**：runner 默认在每步/移动/推进前走 `session.js` 的 `Guard` 校验（当前回合/轮次 `step.round`、待处理掷骰/反应弹窗、目标是否在战斗中、移动边界/同高度占位/碰撞/速度上限、已声明常规预算；遇非阻断弹窗可 `-IgnoreDialogs`，特殊规则单步可在 op 中加 `"forceMove":true`/`"forceCost":true`/`"allowNonSquare":true` 或全局 `-SkipGuard`）。移动与 `bonus:"disengage"` 成功后自动记账；动作 op 可加 `"cost":"action"|"bonus"|"reaction"`（可选 `costAmount`/`costLabel`）——**额外攻击/多段攻击只在第一段标 cost**；写后入账失败会立刻停止并提示回读（先用 `fvtt-ledger.ps1 -Action init` 建账、`show` 查）。
- `actionId` + `targetTokenIds`（+可选 `input`，如 `attackRollMode`、`spellLevel`）是单 action；`actions:[...]` 是一次 execute-turn 多 action；`bonus:"disengage"` 是记账（debug-eval 设 flag + 发聊天卡，不是系统状态）。
- 每 step 的 ops 跑完且 `advance` 不为 false → runner 调 `next-turn`。`advance` 缺省 true。
- runner 每步核对 `battleId`、`turn.tokenId`、可选 `step.round`、actor hp>0；不符立即 STOP(exit 2)。**0 HP 玩家角色（`character`）不再自动跳过，由 Guard 抛 `CHECK_DEATH_SAVE` 暂停处理死亡豁免**；仅 0 HP 的 NPC 且双方仍有存活战力时才自动 `SKIP[...] -> next-turn`。
- `postJs` 只采集 `$t0` 之后且 `speaker.token === 当前行动者` 的 midi 攻击卡；若单步产生多条攻击卡会输出 `MULTIPLE_ROLLS` 提示核对聊天/观察日志。
- 输出：`ACT[tag#n]: d20= total= hit= crit= | dmg[formula=total] | X HP a->b | next=..`，末段 `final`。

## 直调契约（排障用）
- `arcanedesk-cli @c execute-turn --json '@.tmp\file.json' --yes` —— PowerShell 里 **@ 文件参数必须加引号**（否则解析成 splatting）。
- JSON：`{"actions":[{"actionId":"a2_...","targetTokenIds":["..."],"input":{"attackRollMode":"advantage"}}],"advance":true}`；也接受顶层 `actionId/targetTokenIds`；`--advance` 等价 advance:true。
- 输出只投影 `{"status":"completed"}`。骰值读 `game.messages` 的 midi-qol flags：`messageType=="attack"`、`d20AttackRoll`、`attackRoll.total`、`isHit`、`isCritical`、`message.rolls[]`。
- 实测：`advance:false` 的多次 execute-turn + 收尾 `next-turn` 可行。
- `start-combat --json '{"reuseExisting":true}'`：复用现有 combat、补齐 combatant、`startCombat()`；不重掷已有先攻；不需 `--yes`。
- `next-turn`：`game.combat.nextTurn()`，不需 `--yes`，返回 `{ok:true,data:{combat:{round,turn,current,next}}}`。
- `turn-context`/`battle-context` 返回**裸对象**（无 `{ok,data}` 包装）；`debug-eval`/`doctor` 等有包装。`round=0 / index=null` = 未 start；结束时只回 `{schema,battleId:null,ended:true}`。
- HP0 判断以 `hp<=0` 为准（`defeated` 可能滞后）。

## 移动 / debug-eval
- CLI 无 move 命令：`debug-eval` 里 `await canvas.scene.updateEmbeddedDocuments("Token",[{_id,x,y}])`。**坐标以 `scene.tokens.get(id).x/y`（document）为准**；placeable 的 t.x/t.center 可能滞后（曾出现 placeable.x=0 而 document 正确）。移动后先重读；**超时/报错不要盲目重放**。
- 测距 `canvas.grid.measurePath([{x,y},{x,y}]).distance`（ft；斜向按世界规则）。`canvas.tokens.contents` 不存在（v13）→ `canvas.tokens.placeables` 或 `.get(id)`。
- `debug-eval` 需 `ARCANE_FVTT_DEBUG_EVAL=1`、`ARCANE_FVTT_ORIGIN=<origin>`（`deputy-common.ps1` 会按配置设好）；script 是 async 函数体，要 `return` JSON 可序列化值；`--script $js` 可传多行字符串。
- 有些合法动作没有 CLI contract（例如自指的 rider 伤害）：用 debug-eval 手动结算并记账——Roll → `applyDamage` → 扣资源 → ChatMessage。先确认对象没搞错（自指 damage 不能直接指敌人）。

## 上下文纪律（输出预算）
- 对话里只留决策要用的摘要；**原始 JSON 只写文件、不打印**。CLI 的大输出（如 `battle-context`）用 `--out file *> $null`，或捕获后只输出需要的字段。
- `fvtt-battle-state.ps1` 默认是紧凑摘要（约 350 B）：每 token 一行、距离一行、行动者一行；要看 id/px/全部动作才加 `-Full` / `-ListActions`。
- `fvtt-battle-actions.ps1` 带上 `-Token <TAG>` 和/或 `-Match <regex>`；不要 `-All` 打全表。
- `use-action` 用 `fvtt-use-action.ps1 -ArgsFile <json>`：stdout 一行摘要，完整收据写到 `.tmp\last-use-action.json`。`itemId`/`activityId` 用 `fvtt-battle-uses.ps1 -Token ... -Match ...` 查（battle-actions 给的是 execute-turn 的 actionId，不是 use-action 的参数）。
- 失败只报 code + message；不要把整段 exception JSON/堆栈贴进对话。单次调用输出控制在几百字节；大范围试错交给 subagent。

## 已知坑
- **暴击校验**：曾见 `isCritical=true` 但自动伤害 formula 没加倍骰（仍是 2d6+5）。读 `rolls[].formula` 确认，按规则补骰或报给用户。
- 超时/异常先重读状态再决定；不重复派发不确定的写操作。
- 改过 state 后记得 `turn-context.actor` 是**当前行动者**：next-turn 后再读，资源会是别人的。
- 战斗可能没自动结束（0 HP 仍在先攻表）：按用户指示收尾，不擅自替玩家判死/结束。

## 脚本
- 副 DM 工具在兄弟 skill `fvtt-deputy-dm` 的 `scripts\`：`fvtt-ledger.ps1`、`fvtt-deputy-action.ps1`、`fvtt-deputy-template.ps1`、`fvtt-deputy-aoe.ps1`、`fvtt-deputy-manual.ps1`、`fvtt-deputy-move.ps1`、`fvtt-deputy-watch.ps1`
- `<s>\fvtt-session.ps1` + `session.js` 战斗全生命周期管理与页面事件观察器（`Audit`/`Snapshot`/`Options`/`Start`/`Watch`/`Collect`/`Stop`/`Finish`/`Report`/`Reset`）
- `<s>\fvtt-battle-state.ps1` 只读战况快照（默认只测当前行动者到存活目标距离；`-Quick`/`-AllDistances`/`-Full`）
- `<s>\fvtt-battle-actions.ps1` 只读 actionId 速查（`-Token`/`-Match` 过滤）
- `<s>\fvtt-battle-uses.ps1` 只读 itemId+activityId 速查（use-action 用）
- `<s>\fvtt-use-action.ps1` use-action 的静默包装（一行摘要，raw 收据落 stateDir 的 `last-use-action.json`）
- `<s>\fvtt-combat-runner.ps1` 批处理执行（ops）
- `<s>\fvtt-goblin-watch.ps1` 只读回合监听（后台 job）
- 具体战役的实测记录/案例应放在你自己的本地笔记里，不要写回可分发的 skill 正文

## 未验证 / 边界（详见 `fvtt-deputy-dm`）
- **已实测可行**：`use-action` 轮外执行 reaction / legendary·mythic；`attackRollMode` 显式传参生效；`fvtt-deputy-action.ps1` 走 midi 工作流并记账。
- **placed-template / wait-for-human**：CLI 的 `execute-turn`/`use-action` 直跑会在 `WorkflowState_AwaitTemplate` 挂起（超时 indeterminate）→ 不要用。**用 `fvtt-deputy-template.ps1`（2026-12-19 实测跑通整条链，见 `fvtt-deputy-dm` §4）**；手动 `fvtt-deputy-aoe.ps1` 仍是兜底。误触可用 `MidiQOL.Workflow.removeWorkflow("ChatMessage.<id>")` 清掉。
- **状态自动化**：不要假设 midi 会仅因 actor 带某个 status 就自动调整攻击骰（视世界设置/effects 而定，需实测）。`fvtt-deputy-action.ps1` 的简化状态判定只是兜底；正路是用 DAE/midi effect flags 表达优劣势。
- 借机攻击：`fvtt-deputy-move.ps1` 只列 `OA-CANDIDATE`（含 reactionAvailable），不自动执行；用 `fvtt-deputy-action.ps1 -Cost reaction` 由 DM 决定后执行。
- 困难地形/寻路：`fvtt-deputy-move.ps1 -TerrainMultiplier` 手动指定；无墙/LOS 寻路（本世界 walls=0），复杂地形/掩体/视线仍靠 DM。
- 0 HP：NPC 用 `fvtt-ledger.ps1 -Action sync` 设 `defeated=true`（或 runner 的 HP≤0 skip）；玩家用 `fvtt-deputy-manual.ps1 -Mode deathsave`（原生 rollDeathSave 实测）。
- 仍未自动化：invisible/frightened/exhaustion 等复杂状态、专注被打断的体质豁免、反应触发窗口的自动判定（watcher 只告知有 midi 消息打到我的 token）、其它系统/模组的特殊 activity。
- 不代操非托管 token；每次行动仍按用户本轮交办范围。


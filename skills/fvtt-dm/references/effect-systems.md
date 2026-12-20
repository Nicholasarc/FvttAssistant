# ActiveEffect / DAE / midi-qol / aura 调研笔记（2026-12-19）

实测环境：Foundry 13.351、dnd5e 5.3.3、midi-qol 13.0.63、DAE 13.0.28、ActiveAuras 0.12.7、auraeffects 1.5.2、times-up 13.1.9。
所有结论来自实际模块源码（从 Foundry 服务器下载的模块文件）与该世界运行时查询；未验证的会标注。

## 1. Foundry 核心 ActiveEffect

文档字段（dnd5e 的 effect.toObject() 实测）：`_id, flags, changes, disabled, duration, origin, tint, transfer, name, description, statuses, img, type, system, sort`。
`changes[]`：`{ key, mode, value, priority }`，`key` 是任意点路径。

`CONST.ACTIVE_EFFECT_MODES`（运行时实测）：

| 名称 | 数值 |
|---|---|
| CUSTOM | 0 |
| MULTIPLY | 1 |
| ADD | 2 |
| DOWNGRADE | 3 |
| UPGRADE | 4 |
| OVERRIDE | 5 |

- `actor.appliedEffects`：当前生效的 effect 集合（含 item transfer / enchantment 带来的）。
- `actor.effects`：直接挂在 actor 上的 effects（含 disabled 的）。
- item 上的 effect（如 Shield）`transfer:false`、`disabled:true`，由 activity 触发时才应用；`origin` 指向 item。
- duration 例：`{rounds:1}` 创建后 dnd5e 会补 `startTime/startRound/startTurn/type:"turns"/duration/_combatTime`（实测）。
- 状态（poisoned 等）就是带 `statuses` 的 ActiveEffect；`actor.toggleStatusEffect(id,{active:true})` 可用，但若 actor `system.traits.ci` 免疫该状态，effect 会被系统清掉（回读为空）——不是写入失败。

数据路径 key 实例（本世界已存在的 effects）：
- `system.attributes.ac.bonus` ADD "5"（Shield）
- `system.abilities.wis.save.roll.mode` ADD "-1"（降咒给豁免劣势；对所有 ability 类似）
- `system.attributes.movement.walk` OVERRIDE "0"（催眠图纹）
- `system.damage.base.number/denomination` OVERRIDE（橡棍术）
- `system.method` OVERRIDE "spell"（Charm Person）
- `flags.midi-qol.disadvantage.attack.mwak`（某角色身上的 sample effect，value ""，mode ADD——**注意：midi 的 `evalAllConditions` 读的是 change.value 的表达式结果，value 空串大概率不生效**；见下）

## 2. DAE（Dynamic effects using Active Effects）

- 全局对象 `DAE` 存在；`game.modules.get("dae").api` 暴露 `allValidSpecKeys`（本世界 2482 个）、`daeSpecialDurations`、`evalExpression`、`activeEffects` 等。
- `allValidSpecKeys` 是可用 key 的权威清单（DAE + midi-qol 合成的 ValidSpec 展开），涵盖：
  - `flags.midi-qol.advantage.* / disadvantage.* / noAdvantage.* / noDisadvantage.*`
  - `flags.midi-qol.grants.*`（对攻击者/目标授予优劣势、必中、重击等）
  - `flags.midi-qol.fail.* / success.*`（强制失败/成功）
  - `flags.midi-qol.max.damage.* / min.damage.*`、`critical.*`、`magicResistance.*`
  - `flags.midi-qol.optional.NAME.*`（可选项/触发式）
  - dnd5e 原生：`system.abilities.*.bonuses.check/save`、`system.abilities.*.save.roll.mode`、`system.attributes.ac.*`、`system.attributes.hp.*`、`system.attributes.movement.*`、`system.damage.*` 等
  - 以及 `flags.midi-qol.*` 的许多状态/条件键。
  - 具体写法示例：`flags.midi-qol.advantage.attack.all`、`flags.midi-qol.disadvantage.save.dex`、`flags.midi-qol.grants.advantage.attack.mwak`、`flags.midi-qol.optional.NAME.attack.rwak`。
- DAE 特有 flags（在源码中出现）：
  - `flags.dae.specialDuration`: 字符串数组。times-up 处理 `turnStart`/`turnEnd`/`combatEnd`；midi-qol 处理事件型：实测代码中的 include 值包括 `1Action, 1Attack, 1Critical, 1Fumble, 1Hit, 1Reaction, 1Spell, Bonus Action, DamageDealt, Initiative, isAttacked, isDamaged, isHealed, isHit, isHitCritical, isMoved, Reaction, Turn Action, zeroHP`；还有 rest/day 相关的 `newDay, shortRest, longRest`。
  - `flags.dae.stackable`（`count`/`multi` 等）、`flags.dae.stacks`、`flags.dae.durationExpression`、`flags.dae.itemMacro` / `flags.dae.activityMacro`、`flags.dae.enableCondition` / `disableCondition`、`flags.dae.macroRepeat`、`flags.dae.disableIncapacitated`、`flags.dae.autoCreated`、`flags.dae.actor`、`flags.dae.activity`、`flags.dae.specialDuration`。
- change.value 可写表达式（`@abilities.str.mod` 等 roll data），由 DAE 求值。
- 未验证：enableCondition/disableCondition 语义、stacks、复杂表达式。

## 3. midi-qol 读 flag 的机制（实测源码 evalAllConditions）

```js
// 简化：evalAllConditions(actorRef, "flags.midi-qol.advantage.attack.all", conditionData)
const effects = actor.appliedEffects.filter(ef => ef.changes.some(change => change.key === flag));
for (const effect of effects) for (const change of effect.changes) {
  if (change.key === flag) { const condValue = await evalCondition(change.value, conditionData, ...); if (condValue) returnValue = condValue; }
}
```
要点：
- 读的是 **actor.appliedEffects** 里的 changes（不是 actor.flags 里的裸布尔值）。
- 读的是 **change.value 的表达式结果**：`"true"` 判真；空串 `""` 很可能为假 → 别用空串。
- midi 源码里的示例 change：`{ key: "flags.midi-qol.advantage.attack.mwak", mode: CONST.ACTIVE_EFFECT_MODES.CUSTOM, value: "true" }`（mode CUSTOM=0，value "true"）。
- 实测生效：`changes:[{key:"flags.midi-qol.advantage.attack.all",mode:0,value:"true"}]` → 攻击卡 `advantageMode=1`、`2d20adv`、文本 `ADV: attack.all`。
- 显式 `attackRollMode:"disadvantage"`（use-action 的 top-level）同样生效 → 那是 CLI 直传，不走 effect。

## 4. Aura 两套模块

### ActiveAuras 0.12.7
- effect 的 `flags.ActiveAuras` 字段（表单/源码实际字段）：
  `isAura(bool), aura("All"等), nameOverride, radius(字符串，可带表达式), alignment, type, customCheck, ignoreSelf(bool), height(bool), hidden(bool), displayTemp(bool), hostile(bool), onlyOnce(bool), wallsBlock("system"|true|false), statuses[], applied(内部), Paused(内部), isMacro(内部)`。
- 行为（源码 CollateAuras）：
  - `generateConfigMap` 遍历 `canvas.tokens.placeables` 的 `testToken.actor.allApplicableEffects()`，收集 `flags.ActiveAuras.isAura` 的 effects；**跳过 hidden token（世界设置 `remove-hidden-auras=true` 时）**、0 HP（`dead-aura=true` 时）、`flags.multilevel-tokens` 的 token；actor 类型 vehicle/group 跳过。
  - 对每个目标 token：按 `flags.ActiveAuras.aura`（`DispositionCheck` 处理 All/Enemy/Ally 等）、alignment、type、customCheck、hostile、ignoreSelf、wallsBlock、height 判定；把 effect 复制到目标 actor，名称后缀 `" (In Aura)"`，并写 `flags.ActiveAuras.applied=true/isAura=false/Paused`，`origin` 指向源。
  - 由 ActiveGM 执行：`game.settings.get("ActiveAuras","ActiveGM")` 记录的在线 GM；其他客户端的 `CONFIG.AA.GM=false` 不跑 collate，但效果会经同步出现在目标 actor 上（1–3 秒）。
  - 触发 hooks：createToken/deleteToken/updateToken、create/update/deleteActiveEffect、canvasReady、updateCombat/…、createWall/…、updateMeasuredTemplate/…；以及创建 aura effect 时（`flags.ActiveAuras.isAura`）触发 collate。
  - 实测：源 token 挂 aura effect（后文模板）→ 解除 hidden + 微动触发 → 友军 actor 出现 `"… (In Aura)"`（changes 同源）；友军攻击 advantageMode=1、2d20adv；把友军移出 30ft → 其 aura effect 自动消失。
  - 世界设置（实测 live）：`remove-hidden-auras=true, dead-aura=true, wall-block=false, combatOnly=false, ActiveGM=<某GM用户id>`。
- API：`window.ActiveAuras` / `game.modules.get("ActiveAuras").api.ActiveAuras`（`MainAura`, `UpdateToken`, `UpdateAllTokens`, `CreateActiveEffect`, `RemoveActiveEffects`, `movementUpdate`）。

### auraeffects 1.5.2
- 另一种 aura：ActiveEffect 自己带 `system.*` 字段（`AuraActiveEffectData` 实测 schema）：
  `applyToSelf(bool 默认true), bestFormula, canStack(bool false), collisionTypes(Set 默认["move"]；light/move/sight/sound), color, combatOnly(bool false), disableOnHidden(bool true), distanceFormula(String "0"), disposition(Number/枚举), evaluatePreApply(bool false), opacity(Number), overrideName, script(JavaScript), stashedChanges, stashedStatuses, showRadius(bool false)`。
- `distance` getter = `new Roll(distanceFormula || "0", parent.parent?.getRollData()).evaluateSync({strict:false}).total`。
- 当 effect 是 aura（distance>0）时，它会生成副本挂到附近 actor（`flags.auraeffects.fromAura`），并按 `disposition`/`collisionTypes` 判定（getNearbyTokens）。dnd5e 转换（transformActor）时会清理下游副本。
- 本世界**未发现实际使用此模块的 effect** → 未实测；与本套 ActiveAuras 二选一，别混用。

## 5. 创建效果的代码口径（实测）

```js
const actor = canvas.tokens.get(tokenId).actor;              // unlinked token → 合成 actor
const [e] = await actor.createEmbeddedDocuments("ActiveEffect", [{
  name: "优势：下一次攻击（1Attack）",
  changes: [{ key: "flags.midi-qol.advantage.attack.all", mode: 0, value: "true" }],
  flags: { dae: { specialDuration: ["1Attack"] } },
  duration: { rounds: 1 },
  transfer: false
}]);
```
- 返回的 effect 在 `actor.effects` 里；`disabled:false`；`actor.appliedEffects` 包含它。
- 攻击后（`fvtt-deputy-action.ps1` → `use-action` → midi 工作流）实测：`advantageMode=1`、terms [20, 18(discarded)]、文本 `Advantage ... ADV: attack.all`；随后 `actor.effects` 为空（`1Attack` 自动过期）。
- `actor.deleteEmbeddedDocuments("ActiveEffect", [id])` 删除。
- Item 上创建：`item.createEmbeddedDocuments("ActiveEffect",[data])`；配 `transfer: true` 时会随装备/转移（**未测**）。

## 6. 常见坑

- 用错 key 不报错 → 打一骰或看 `actor.appliedEffects[].changes` 才知道；先拿 `allValidSpecKeys` 校验。
- midi 只读 `change.value`，空串/写错表达式=没效果；用 `"true"`。
- flag 的 scope 要用 `"world"`（`setFlag("fvtt-deputy-dm",…)` 会抛 not valid scope）。
- ActiveAuras：hidden token 默认不参与；需要 ActiveGM 在线；创建后要等 collate（1–3s）或触发 token 更新；移动出范围后副本会被移除。
- 状态免疫（traits.ci）会清掉 effect，不是失败。
- 改动世界前先确认；先在临时 token 上测试并清理。

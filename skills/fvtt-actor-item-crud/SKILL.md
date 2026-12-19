---
name: fvtt-actor-item-crud
description: 在 Foundry VTT（dnd5e + midi-qol）里对 Actor 的内嵌 Item（feat、weapon/equipment/item、consumable、spell 等）做规范的增删改查：添加/复制/修改/删除、更新 activities、写 midi-qol 的 midiProperties、onUseMacroName、macroData 等参数并回读验证。当用户要改某个 Actor 身上的专长/物品/法术/活动，或设置、排查 midi-qol 活动参数与 onUse 宏写法时使用。不负责战斗代操或批量导入整个合集。
---

# FVTT Actor 物品 CRUD（dnd5e + midi-qol）

## 适用与基线

- 适用于 **Actor 身上的内嵌 Item**：`feat`、`weapon`、`equipment`、`consumable`、`tool`、`loot`、`spell` 等，以及它们的 `system.activities` 和 midi-qol 附加字段。
- 不负责：整本合集导入（`fvtt-plutonium-import`）、战斗代操（`fvtt-combat-dm`）、角色卡翻译（`fvtt-actor-translate`）、**整个 Actor 的创建 / 头像 token 制作**（用 `fvtt-actor-create`）。
- 2026-12-19 实测版本：Foundry `13.351` / dnd5e `5.3.3` / midi-qol `13.0.63` / DAE `13.0.28`。换版本先重读 schema/源码；midi-qol 字段可能随版本变。
- 前置：连接规则见 `fvtt-arcanedesk-local`、`arcane-cli-shared`；字段陷阱见 `fvtt-dnd5e-data-model`。CLI 连接参数来自项目根 `.fvtt-assistant.json`（cdpPort / profile / targetUrl）；`debug-eval` 需 `ARCANE_FVTT_DEBUG_EVAL=1` 与 `ARCANE_FVTT_ORIGIN=<origin>`。

**安全规则**

1. 先只读看目标 Actor / Item；不要拿在跑玩家的角色卡做试验。要试新写法就建临时 Actor，测完删除。
2. 改/删前存一份 `item.toObject()`（写到 `.tmp/` 的 JSON 即可）用于回滚。
3. 不要手写整个 activity 对象；用同版本的合集样本或既有活动**克隆→改字段**。
4. 写入后必须**重新取对象**回读；没回读不算完成。

---

## 0. 读（Read）

```js
const actor = game.actors.get(actorId);       // 重名时不要用 getName
const items = actor.items;                    // 内嵌 Item 集合
const rows = actor.items.map(i => ({
  id: i.id, name: i.name, type: i.type,
  level: i.system.level ?? null,
  acts: i.system.activities ? [...i.system.activities].map(a => ({ id: a.id, type: a.type })) : []
}));

const item = actor.items.get(itemId);         // actor.items.getName(name) 在重名时有歧义
const obj = item.toObject();                  // 普通对象；包含 system.activities
const acts = obj.system.activities ? Object.values(obj.system.activities) : []; // 不要用 Object.keys 读活对象
```

- `item.type` 常见：`feat / spell / weapon / equipment / consumable / tool / loot / container / class / subclass / race / background`。
- 实测 5.3.3 的字段（按需读，不必全记）：
  - **所有 Item**：`system.description.value`（HTML）、`system.activities`、`system.uses`、`system.properties`、`system.identifier`、`system.source`。
  - **feat**：`system.type`、`system.prerequisites`、`system.requirements`、`system.advancement`（一般留空）、`system.activities`。
  - **spell**：`system.level`（0–9）、`system.school`（短码 `abj/con/div/enc/evo/ill/nec/trs`）、`system.method`、`system.prepared`、`system.activation`、`system.range`、`system.duration`、`system.target`、`system.materials`、`system.properties`（例：`["vocal","somatic","material"]`）。`prepared` 等枚举改动前先对照 2024 合集样本。
  - **weapon / equipment / consumable**：`equipped`、`proficient`、`quantity`、`damage`、`range`、`properties`、`magicBonus`、`attunement` 等。
- 活动：`system.activities` 是 `ActivityCollection`。`toObject()` 后是 `{ [activityId]: { _id, type, ... } }`。midi-qol 启用时，类被换成 `MidiAttackActivity / MidiSaveActivity / MidiDamageActivity / MidiUtilityActivity ...`，所以每个 activity 对象上会多出 midi-qol 字段（见 §3）。
- 需要看完整原样：`item._source` 是数据库里的原始数据；`item.toObject()` 是带默认值的可写视图。

---

## 1. 增（Create）

### 从合集复制（首选；field 与 activities 完整）

```js
const pack = game.packs.get(packId);               // 先用 game.packs 目录确认 packId
const idx = await pack.getIndex();                  // 可能很大，按 name/type 找
const entry = idx.contents.find(e => e.name === "<name>" && e.type === "<type>");
const src = await pack.getDocument(entry._id);
const data = src.toObject();
delete data._id;                                     // 必须删；其余 source/flags/activities 保留
const [created] = await actor.createEmbeddedDocuments("Item", [data]);
```

- 实测通过：`dnd5e.spells24` 的法术、`dnd5e.feats24` 的专长、`dnd5e.equipment24` 的武器。法术/武器带原版 activities；被动 feat 可以没有 activities。
- 复制 Actor 上已有条目：`const data = item.toObject(); delete data._id; data.name = "<新名>"; await actor.createEmbeddedDocuments("Item",[data]);`（实测保留活动）。
- **最小 feat（无活动）**实测可建：
  ```js
  await actor.createEmbeddedDocuments("Item", [{
    name: "<名称>", type: "feat",
    system: { description: { value: "<p>...</p>" } }
  }]);
  ```
- 带动作的 feat / 自定义能力：用同版本一样本的活动做模板（克隆整个 `data` 再改 `name`、`description`、`system.activities` 里对应字段），不要从空白手写 activity。需要更多操作经验时看 `fvtt-dnd5e-data-model` §3。
- 不建议把已有 Item 的 `type` 改成另一种（schema 不同）；当作新建处理。

### 自检
`actor.items.get(created.id)` 存在；`created.type`、`created.name` 对；`created.system.activities.size > 0`（带活动的条目）。

---

## 2. 改 / 删（Update / Delete）

### Item 的平面字段

```js
await item.update({
  name: "<新名>",
  "system.description.value": "<p>...</p>"
});
```

- 冒号路径写平铺字段，正常合并；`update` 返回后要重新读 `item.name` / `item.system.description.value` 是新的才算成功。
- `system.properties`、`system.uses` 等若包含对象/数组，**整块赋值**，不要用下标路径。

### Activity —— 改嵌套字段与数组的正确写法

```js
const act = item.system.activities.get(activityId);

// 改嵌套对象 / 数组：读出整块 → 改副本 → act.update 传完整对象
const dmg = foundry.utils.deepClone(act.toObject().damage);
dmg.parts[0].number = 2;           // 例：改骰数
await act.update({ damage: dmg });

// ⚠ update 之后旧引用可能过期，必须重新取：
const fresh = item.system.activities.get(activityId);
fresh.toObject().damage.parts[0].number;   // 2
```

- **实测有效**：`act.update({ damage: 完整的 damage 对象 })` 保留 `number/denomination/denomination/types/scaling/custom` 等全部字段；`act.update({ midiProperties: 完整对象 })`、`act.update({ macroData: {...} })` 同样持久化。
- **反例（务必避免）**：
  ```js
  // ❌ 带数组下标的点路径：会触发 MidiAttackActivity 校验错误，可能把 damage part 的
  //    number/denomination 丢掉（本桌 2026-12-19 实测）
  await item.update({ "system.activities.<id>.damage.parts.1.types": ["lightning"] });
  ```
- 只改一个字段也建议把所在**整个子对象**传全：`act.update({ activation: {...完整 activation...} })`。局部 `act.update({ activation: { type: "bonus" } })` 实测能写入 `type`；但缺键时其他键是保留还是被重置，未逐一验证——不要依赖部分合并。
- `activityId` 是 `system.activities` 键（`_id`），不是 `identifier`。查 id 用 `Object.values(item.toObject().system.activities)`。
- Activity 实例上实测有 `update(...)` 与 `delete()`；本 skill 只要求会用 `update`。删除单个活动可在临时 Actor 上验证后再做；更稳的做法是整条 Item 备份后重建。
- ❗ **陈旧引用陷阱**：`act.update(...)` 返回成功后，之前那个 `act` 变量的 `act.midiProperties` / `act.activation` 可能还是旧值；`item.toObject()` 里已经是新值。**判定成功要重新 `item.system.activities.get(id)`**。

### 删除

```js
const backup = item.toObject();            // 先落盘
await item.delete();                       // 或 actor.deleteEmbeddedDocuments("Item", [id])
// 校验：actor.items.get(id) === undefined
```

- 删除不可撤销；玩家卡上的物品尤其要先备份并确认。
- 单删用 `item.delete()` 已实测；批量可用 `actor.deleteEmbeddedDocuments("Item", [id, ...])`（标准 API；本次未单独实测批量形式）。

---

## 3. midi-qol 13.0.63 参数与写法

读源码（只读）：把 `http://<host>/modules/midi-qol/midi-qol.js`（1.77 MB）下载到 `.tmp/` 检索。下面行号对 13.0.63。完整字段表见 `references/midi-qol-activity-parameters.md`。

### 3.1 三层要分清

| 层 | 位置 | 用途 |
|---|---|---|
| on-use 宏 | `item.flags["midi-qol"].onUseMacroName` | workflow 在各 pass 调用命名宏 / ItemMacro |
| activity 自动化参数 | `activity.midiProperties`（及顶层 midi 字段） | 该活动的消耗、对话框、目标确认、魔法伤害、触发活动等 |
| activity 内嵌脚本 | `activity.macroData { name, command }` | 单个活动自带的脚本宏（`activity.macro` 可读） |

另有一大类 Active Effect / Actor 用的公式型旗标（`flags.midi-qol.advantage.all`、`grants.*`、`DR.*` 等），由 `MidiQOL.midiFlags` 暴露；那是 AE 的写法，**不要**塞进 activity.midiProperties。运行时查：`MidiQOL.midiFlags`、`MidiQOL.MQOnUseOptions`。

### 3.2 on-use 宏（item 级）

```js
await item.setFlag("midi-qol", "onUseMacroName", "[postDamageRoll]ItemMacro");
// 多个： "[preAttackRoll]MyMacro,[postActiveEffects]ItemMacro"
await item.unsetFlag("midi-qol", "onUseMacroName");
```

- 格式：英文逗号分隔；每项 `[pass]macroName`；**省略 `[pass]` 时默认 `postActiveEffects`**（源码 `OnUseMacro` 解析）。
- `onUseMacroParts` 是派生的 `{items:[{macroName, option}]}`：**只读，不要直接写**。实测 `setFlag(onUseMacroName)` 后它会自动出现；`unsetFlag` 后回到 `{items: []}`。
- `ItemMacro` 解析该 item 的 `flags.dae.macro`（回退 `flags.itemacro.macro`）`{name, command}`；其他名字按世界 Macro / `ItemMacro.<uuid>` 解析（源码 14282–14305）。
- 常用 pass（全量用 `Object.keys(MidiQOL.MQOnUseOptions)`）：
  `preTargeting`, `preItemRoll`, `templatePlaced`, `preAttackRoll`, `preAttackRollConfig`, `preCheckHits`, `postAttackRoll`, `preSave`, `postSave`, `preDamageRoll`, `postDamageRoll`, `preDamageRollConfig`, `preDamageApplication`, `damageBonus`, `preActiveEffects`, `postActiveEffects`, `isTargeted`, `isPreAttacked`, `isAttacked`, `isHit`, `preTargetSave`, `isSave`, `isSaveSuccess`, `isSaveFailure`, `preTargetDamageApplication`, `postTargetEffectApplication`, `isDamaged`, `all`。
  `MidiQOL.MQOnUseOptions` 里还有大量 `preWorkflowState_*` / `postWorkflowState_*` 钩子；不要手拼没验证过的名字。

### 3.3 `activity.midiProperties`（逐活动字段）

写法（实测持久化）：

```js
const act = item.system.activities.get(activityId);
const mp = foundry.utils.deepClone(act.toObject().midiProperties);
mp.autoConsume = true; mp.magicDamage = true; mp.confirmTargets = "never";
mp.ignoreTraits = ["idr.fire"];        // SetField，toObject 为数组
await act.update({ midiProperties: mp });
const fresh = item.system.activities.get(activityId).toObject().midiProperties;  // 回读
```

最常用字段（默认值来自 `MidiActivityMixin.defineSchema`，行 6716–6780）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `autoConsume` | `false` | 自动消耗资源（不弹消耗确认） |
| `forceConsumeDialog` / `forceRollDialog` / `forceDamageDialog` | `"default"` | `"default"｜"always"｜"never"`；强制/禁止对应配置对话框 |
| `confirmTargets` | `"default"` | `"default"｜"always"｜"never"` |
| `autoTargetType` | `"any"` | AES 自动目标类型：`any｜ally｜notAlly｜enemy｜notEnemy｜neutral｜notNeutral｜hostile｜notHostile｜Friendly｜notFriendly`（源码 31601–31614，大小写如此） |
| `ignoreTraits` | `[]` | SetField；取值 `idi｜idr｜idv｜ida｜idm` 或 `idr.fire` 这类 `类别.伤害类型`（源码 31548–31599） |
| `magicEffect` / `magicDamage` | `false` | 把效果/伤害当作魔法处理 |
| `noConcentrationCheck` / `skipConcentrationCheck` | `false` | 跳过专注豁免检定 |
| `ignoreFullCover` | `false` | 忽略全掩护 |
| `removeChatButtons` | `"default"` | `default｜off｜attack｜damage｜all｜everything` |
| `autoCEEffects` | `"default"` | `default｜none｜itempri｜cepri｜both`（Convenient Effects 自动应用） |
| `triggeredActivityId` | `"none"` | 触发同 item 内另一个 activity（填 id 或 identifier） |
| `triggeredActivityTargets` | `"targets"` | `self｜targets｜hitTargets｜missedTargets｜failedSaves｜saveTargets｜retarget` |
| `triggeredActivityRollAs` | `"self"` | `self｜firstTarget｜firstHitTarget｜firstMissedTarget｜firstSaveTarget｜firstFailedSaveTarget` |
| `triggeredActivityConsume` / `triggeredActivityConfigure` | `true` | 触发活动是否消耗/按配置执行 |
| `triggeredActivityConditionText` | `""` | 触发条件公式 |
| `autoTargetAction` / `rollMode` / `otherActivityCompatible` / `identifier` / `chooseEffects` / `toggleEffect` / `displayActivityName` 等 | — | 较少用；查 references 表与模板 |

同活动上还有这些 midi 顶层字段（实测 toObject 可见）：

- `macroData: { name, command }` —— 实测 `act.update({ macroData: {...} })` 可写可读。
- `useConditionText`、`useConditionReason`、`effectConditionText`（条件公式字段）。
- `ignoreTraits: { idi, idr, idv, ida, idm }`（布尔，作用于伤害类型，如伤害免疫类别——与上面的 `midiProperties.ignoreTraits` 集合不是同一个字段）。
- `isOverTimeFlag`、`overTimeProperties{ turnChoice:"start"|"end", saveRemoves:boolean, rollAs:"target"|"source", preRemoveConditionText, postRemoveConditionText }`（持续伤害/效果）。
- `otherActivityId` / `otherActivityAsParentType`（另一活动作为父类型/子活动的关联）。

### 3.4 给 script macro 的数据

- 13.0.63 的宏通过 `activity.macroData` / `item.flags.dae.macro` 存 `{name, command}`（script 类型宏体）。实测写入读回正常；**未实际执行过**这些宏，不能声称运行结果已验证。
- 自定义脚本体里可用的 `args/workflow/actor/item/activity` 等变量随 pass 而变；写宏前先看 `MidiQOL.MQOnUseOptions` 和 workflow 源码，不要猜。

---

## 4. 验证清单

1. `actor.items.get(id)` 仍存在（改）或已消失（删）；数量没意外变化。
2. **重新取** item / activity 再读：`item.toObject()` 里改的字段是新值；数组元素仍完整（`number/denomination/types` 等没丢）。
3. 带活动的 item：`system.activities` 的 `_id`/`type` 与预期一致；类型没被改动成别的活动类。
4. `flags["midi-qol"].onUseMacroName` 与你写的一致；`onUseMacroParts.items[].option/macroName` 派生对。
5. 临时 Actor 测试后删除，确认 `game.actors.get(testId) === undefined`；不留下孤立世界 Item。
6. CRUD 通过 ≠ 战斗自动化通过：要确认命中/伤害/消耗/宏真的生效，必须在测试场景实际用一次（另读 `fvtt-combat-dm`）。

---

## 5. 已验证 / 未验证（2026-12-19，Foundry 13.351 / dnd5e 5.3.3 / midi-qol 13.0.63）

**已验证（临时 NPC 上做完即删）**
- 读取 `actor.items`、`item.toObject()`、ActivityCollection。
- 从 `dnd5e.spells24` / `dnd5e.feats24` / `dnd5e.equipment24` 用 `getIndex → getDocument → toObject → delete _id → createEmbeddedDocuments` 添加；最小 feat 直接建；复制既有 item 成副本；`item.update(name/description)`；`item.delete()`。
- `act.update({activation:{...}})`、`act.update({midiProperties: 完整对象})`、`act.update({damage: 完整对象})`、`act.update({macroData:{...}})` 写入并回读；`midiProperties.ignoreTraits` 数组写入；`setFlag/unsetFlag("midi-qol","onUseMacroName")` 与派生 `onUseMacroParts`；`setFlag("dae","macro",{name,command})` 读回。
- 发现并验证：`act.update` 后旧 `act` 引用读到的值可能是旧的；必须以重新获取的对象为准。
- 确认 `setFlag` 用 `onUseMacroName` 为源、`onUseMacroParts` 为派生；写后者会被覆盖/不生效。

**未验证（需要时自测并标在结果里）**
- 真正执行 `ItemMacro` / `macroData` / onUse macro 的效果；`flags.dae.macro` 是否被执行且参数可用。
- `triggeredActivity*`、`isOverTimeFlag` / `overTimeProperties`、`noConcentrationCheck` 等自动化在 Foundry 中的实际行为。
- `prepared`/`level`/`school` 改写后玩家卡法术位与准备列表的刷新效果。
- `Activity#delete()` 的实际清理行为（只确认了方法存在），以及对已有消耗/效果引用做删除时的级联。
- 非 `npc` 类型的 Actor（character、vehicle 等）上新建 item 的默认字段差异。

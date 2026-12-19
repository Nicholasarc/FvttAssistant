# midi-qol 13.0.63 活动参数速查

来源：本机 Foundry 上的 `modules/midi-qol/midi-qol.js`（1,766,986 字节，版本 13.0.63；2026-12-19 下载到 `.tmp/` 只读分析）。行号指该文件。换版本后重新下载源码核对，不要照搬行号。

```powershell
Invoke-WebRequest "http://<host>:<port>/modules/midi-qol/midi-qol.js" -OutFile .tmp\midi-qol.js
```

## 1. 三组容易混的东西

| 名称 | 位置 | 一句话 |
|---|---|---|
| `onUseMacroName` | `item.flags["midi-qol"].onUseMacroName`（Actor 也可有） | 用字符串声明的 on-use 宏：`[pass]macroName`，逗号分隔；`onUseMacroParts` 是自动派生的只读视图 |
| `midiProperties` + midi 顶层字段 | `activity.midiProperties` 等 | 单个活动在 workflow 里的行为（消耗/对话框/目标/魔法/触发/持续效果） |
| `flags.midi-qol.*`（大量） | Actor / Item / ActiveEffect 的 flags | AE 公式旗标（优势、加值、DR 等）；由 `MidiQOL.midiFlags` 暴露，**不是** activity 参数 |

## 2. Activity 模型

midi-qol 启用时 `CONFIG.DND5E.activityTypes` 的 documentClass（运行时实测）：

`attack → MidiAttackActivity`、`save → MidiSaveActivity`、`damage → MidiDamageActivity`、`heal → MidiHealActivity`、`check → MidiCheckActivity`、`cast → MidiCastActivity`、`utility → MidiUtilityActivity`、`enchant → MidiEnchantActivity`、`summon → MidiSummonActivity`、`transform → MidiTransformActivity`、`forward → MidiForwardActivity`、`order → OrderActivity`。

`MidiActivityMixin.defineSchema()`（6716–6780）在 dnd5e 原有活动上加了以下字段（后面是 schema 默认值）：

### 顶层

| 字段 | 默认 / 类型 | 说明 |
|---|---|---|
| `useConditionText` | `""`，MidiConditionField | 使用条件公式 |
| `useConditionReason` | `""` | 条件不满足时显示的提示原因 |
| `effectConditionText` | `""`，MidiConditionField | 效果条件公式 |
| `macroData` | `{name:"", command:""}` | 活动内嵌脚本宏数据；`activity.macro` 即由此生成 Macro 文档 |
| `ignoreTraits` | `{idi:false,idr:false,idv:false,ida:false,idm:false}` | 顶层布尔（伤害类型忽略类别），与 `midiProperties.ignoreTraits`(集合) 不同 |
| `midiProperties` | 见下表 | |
| `isOverTimeFlag` | `false` | 是否持续效果 |
| `overTimeProperties` | 见下表 | 持续伤害/效果参数 |

### `overTimeProperties`

| 字段 | 默认 / 可选 |
|---|---|
| `turnChoice` | `"start"`（`start`｜`end`） |
| `saveRemoves` | `true` |
| `rollAs` | `"target"`（`target`｜`source`） |
| `preRemoveConditionText`、`postRemoveConditionText` | `""` |

### `midiProperties`（全部字段）

| 字段 | 默认值 | 有效取值 / 说明 |
|---|---|---|
| `ignoreTraits` | `[]`（SetField） | `idi｜idr｜idv｜ida｜idm`，或 `数组.伤害类型`，例 `idr.fire`、`idi.cold`（源码 31548–31599） |
| `triggeredActivityId` | `"none"` | 同 item 另一个活动的 **id 或 identifier**；`none` 关闭 |
| `triggeredActivityConditionText` | `""` | 触发条件公式 |
| `triggeredActivityTargets` | `"targets"` | `self｜targets｜hitTargets｜missedTargets｜failedSaves｜saveTargets｜retarget` |
| `triggeredActivityRollAs` | `"self"` | `self｜firstTarget｜firstHitTarget｜firstMissedTarget｜firstSaveTarget｜firstFailedSaveTarget` |
| `triggeredActivityConsume` | `true` | 触发的活动是否消耗 |
| `triggeredActivityConfigure` | `true` | 触发的活动是否弹配置 |
| `autoConsume` | `false` | 自动消耗（不弹消耗确认） |
| `forceConsumeDialog` | `"default"` | `default｜always｜never` |
| `forceRollDialog` | `"default"` | `default｜always｜never` |
| `forceDamageDialog` | `"default"` | `default｜always｜never` |
| `confirmTargets` | `"default"` | `default｜always｜never` |
| `autoTargetType` | `"any"` | `any｜ally｜notAlly｜enemy｜notEnemy｜neutral｜notNeutral｜hostile｜notHostile｜Friendly｜notFriendly`（注意 `Friendly` 首字母大写，源码 31601–31614） |
| `autoTargetAction` | `"default"` | 见运行时 `MidiQOL.midiPropertiesOptions`/模板；本表未穷举 |
| `automationOnly` | `false` | 仅自动化用途 |
| `otherActivityCompatible` | `true` | 可被 otherActivity 引用 |
| `otherActivityAsParentType` | `true` | 以父活动类型执行（活动顶层也有 `otherActivityId` / `otherActivityAsParentType` 字段） |
| `identifier` | `""` | 活动 identifier（可作补位 identifier 用） |
| `displayActivityName` | `false` | 聊天卡显示活动名 |
| `rollMode` | `"default"` | `default` 或 `CONST.DICE_ROLL_MODES` 的值（public/private/blind/self 等） |
| `chooseEffects` | `false` | |
| `toggleEffect` | `false` | |
| `ignoreFullCover` | `false` | |
| `removeChatButtons` | `"default"` | `default｜off｜attack｜damage｜all｜everything`（31364 之后） |
| `magicEffect` | `false` | 效果按魔法处理 |
| `magicDamage` | `false` | 伤害按魔法处理 |
| `noConcentrationCheck` | `false` | 不做专注检定 |
| `skipConcentrationCheck` | `false` | 跳过专注检定 |
| `autoCEEffects` | `"default"` | `default｜none｜itempri｜cepri｜both`（31615–31620） |

> `midiProperties` 在 `toObject()` 里 `ignoreTraits` 是数组，活对象里是 Set。写 `midiProperties` 时传**完整对象**（`foundry.utils.deepClone(act.toObject().midiProperties)` → 改 → `act.update({ midiProperties: mp })`）。

## 3. on-use 宏写法（源码 4273–4324、11530–11680、23930 附近、26654 起）

- 存储（**源**）：`doc.flags["midi-qol"].onUseMacroName`，字符串。类 `OnUseMacros` 构造时按英文逗号分隔，每项交给 `OnUseMacro`：
  - 正则：`(?:\[(?<option>.*?)\])?(?<macroName>.*)`；即 `[pass]macroName`
  - 没有 `[pass]` 时默认 `"postActiveEffects"`。
  - `toString()` 输出 `[option]macroName`，多项用逗号连接。
- `onUseMacroParts = { items: [{ macroName, option, macroPassOptions }] }` 是派生数据。`setFlag("midi-qol","onUseMacroName", "...")` 后自动出现；只读，不要直接写它。
- 收集顺序：`activity.getOnUseMacros()` 取 item 的宏 + actor 的宏（`item.flags["midi-qol"].onUseMacroParts` + `actor.flags["midi-qol"].onUseMacroParts`）；弹药 item 的宏另算。
- 解析：
  - `ItemMacro` → 用 origin item；`ItemMacro.<uuid>` → 从 uuid 找 item。
  - 宏体：`item.flags?.dae?.macro ?? item.flags?.itemacro?.macro`，形如 `{ name, command }`（14282–14305）。
  - 其他 macroName → 按 Macro 名称（workflow.callMacro / resolveMacro）解析。
- `MidiQOL.MQOnUseOptions`（运行时）给出全部 pass：
  - 顶层：`preTargeting, preItemRoll, templatePlaced, preAttackRoll, preAttackRollConfig, preCheckHits, postAttackRoll, preSave, postSave, preDamageRoll, postDamageRoll, preDamageRollConfig, preDamageApplication, damageBonus, preActiveEffects, postActiveEffects, isTargeted, isPreAttacked, isAttacked, isHit, preTargetSave, isSave, isSaveSuccess, isSaveFailure, preTargetDamageApplication, postTargetEffectApplication, isDamaged, all`
  - 以及大量 `preWorkflowState_<状态>` / `postWorkflowState_<状态>`（见运行时键或源码 `MQOnUseOptions`）。不要手拼；需要时从对象里取。
- Pass 名称区分大小写。

## 4. activity.macroData

- `{ name: "", command: "" }`，由 `MidiActivityMixin.defineSchema` 定义。
- `get macro()` → `new Macro({ name: this.macroData.name || this.name, command: this.macroData.command, img: this.img, type: "script" })`；`set macro(m)` → `update({ macroData: {name, command} })`。
- 实测：`await act.update({ macroData: { name: "...", command: "..." } })` 后从 `act.toObject().macroData` 读回正常。
- 只验证了读写；没有验证这些宏被 workflow 调用的实际效果。

## 5. 其他已读到的行为（按源码，不属于 CRUD 必测）

- `forceConsumeDialog === "always"` → 强制显示消耗配置（7146–7147）；`"never"` 或 `autoConsume` → 自动处理（7265–7270）。
- `confirmTargets` 与 `activity.forcedTargetConfirmation`：后者优先，`"always"` 返回 true，`"never"` 返回 false（6318–6320）。
- `autoTargetType` 非 `"any"` 时覆盖 AoE 目标类型（19908–19909）。
- `autoCEEffects` 非 `"default"` 时覆盖全局的自动 Convenient Effects 设置（25330 起）。
- `removeChatButtons` 控制聊天卡按钮移除（16163 起）。
- `midiProperties.ignoreTraits` 是 SetField；`getIgnoreTraitsOptions` 同时生成纯类别项（`idi` 等）和 `类别.伤害类型` 项（31577–31599）。

## 6. 想自己查

在 Foundry 页面里（`debug-eval`，只读）：

```js
return {
  passes: Object.keys(MidiQOL.MQOnUseOptions),
  flags: MidiQOL.midiFlags.map(f => f.name).filter(Boolean).slice(0, 80),
  opts: MidiQOL.midiPropertiesOptions
};
```

或者对 `.tmp/midi-qol.js` 检索 `midiProperties`、`onUseMacroName`、`MidiActivityMixin`、`getIgnoreTraitsOptions`、`ConfigDialogOptions` 等关键词。

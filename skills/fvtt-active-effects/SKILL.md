---
name: fvtt-active-effects
description: 在 Foundry VTT（dnd5e + DAE + midi-qol + ActiveAuras）里读写 ActiveEffect：给 Actor/Item 增删查 effect、校验 DAE/midi 的 effect key、按模板做“优势/劣势/豁免优劣势/光环”等效果并验收（midi 攻击卡 advantageMode、1Attack 到期、光环进/出范围）。当要挂/改/删 effect、写 DAE/midi flag、做 aura、或排查“状态没生效/优势没算”时使用。先读 fvtt-arcanedesk-local 与 fvtt-deputy-dm。
---

# FVTT ActiveEffect 工具箱（effect · DAE · midi-qol flags · aura）

> 实测基线：Foundry 13.351 / dnd5e 5.3.3 / DAE 13.0.28 / midi-qol 13.0.63 / ActiveAuras 0.12.7 / auraeffects 1.5.2。
> 脚本在本 skill 的 `scripts\`（下用 `<s>` 指代）；模板在 `templates\`；细节笔记见 `references\effect-systems.md`。

## 0. 一句话原则

**优劣势、加值、抗性等优先写成 ActiveEffect 的 changes（DAE/midi 的 key），让 midi-qol 去算**；不要自己改掷骰。能用 effect 表达的别用 `-AttackRollMode` 之类的兜底。挂之前想清楚：给谁挂（actor 还是 item→transfer）、持续多久（duration / specialDuration）、什么时候消失。

## 1. 三套系统各自是什么（实测）

- **ActiveEffect（核心）**：`changes: [{key, mode, value}]` 改数据路径。mode 常量实测：`CUSTOM=0 MULTIPLY=1 ADD=2 DOWNGRADE=3 UPGRADE=4 OVERRIDE=5`。挂在 actor 上即生效（`actor.appliedEffects`），挂 item 上靠 `transfer`/enchantment。示例：`system.attributes.ac.bonus` ADD "5"（护盾）、`system.abilities.dex.save.roll.mode` ADD "-1"（豁免劣势）、`system.attributes.movement.walk` OVERRIDE "0"。
- **DAE**：扩展 effect 的字段解析（`@abilities.str.mod` 这类 roll data 表达式）、`flags.dae.specialDuration`（例：`1Attack` 掷一次攻击后过期、`turnStart`/`turnEnd`、`combatEnd`、`shortRest`、`isAttacked`、`isDamaged`、`isSave` 等）、`stacks`/`stackable`、`durationExpression`、`enableCondition`/`disableCondition` 等。它把可用的 key 规格列出来：`game.modules.get("dae").api.allValidSpecKeys`（当前版本 2482 个，**写 effect 前用它校验 key 是否存在**）。
- **midi-qol 的 flag keys**（经 DAE 暴露）：`flags.midi-qol.advantage.attack.all`、`flags.midi-qol.disadvantage.save.dex`、`grants.*`、`fail.*`、`success.*`、`max/min.damage.*`、`magicResistance.*`、`optional.NAME.*` 等。**value 用可判真的表达式（常用 `"true"`），mode 用 CUSTOM(0)**。midi 读的是 `actor.appliedEffects` 里 `changes` 的 `value`，不是随便写个 flag 就有效。
- **Aura**（两套模块，别混用）：
  - **ActiveAuras**：effect 上加 `flags.ActiveAuras: { isAura:true, aura:"All", radius:"30", ignoreSelf:true, … }`，模块扫描并把一个 "(In Aura)" 副本挂到范围内 actor 上；源/目标移动会增删。**实测**：创建后需等 collate（或移动/修改 token 触发）；离范围后副本自动消失；hidden 的 token 默认被跳过（`remove-hidden-auras=true`）。
  - **auraeffects**：effect 自带 `system.distanceFormula` 等字段的另一种 aura 实现；本世界没实际数据，未测。
- 条件状态（poisoned 等）本身是带 `statuses` 的 ActiveEffect；`toggleStatusEffect` 给非免疫目标加即可；免疫（`traits.ci`）会被清掉。

## 2. 用法

```powershell
$s = '<本 skill 的 scripts 目录>'
# 列出 actor 的 effects / 某个 item 自带的 effects
pwsh -File "$s\fvtt-effect.ps1" -Action list -TokenId <tokenId>
pwsh -File "$s\fvtt-effect.ps1" -Action list -TokenId <tokenId> -ItemName "Shield"
# 看一个 effect（-EffectId 或 -EffectName）
pwsh -File "$s\fvtt-effect.ps1" -Action show -TokenId <tokenId> -EffectName "优势：下一次攻击（1Attack）"
# 按 JSON 创建（先 -DryRun 看 changes/unknownKeys）
pwsh -File "$s\fvtt-effect.ps1" -Action create -TokenId <tokenId> -EffectFile "<本skill>\templates\advantage-attack-1attack.json" -DryRun
pwsh -File "$s\fvtt-effect.ps1" -Action create -TokenId <tokenId> -EffectFile "<本skill>\templates\advantage-attack-1attack.json"
# 删除
pwsh -File "$s\fvtt-effect.ps1" -Action delete -TokenId <tokenId> -EffectId <effectId>
```

- 默认作用于 **token 的 actor**；unlinked token 改的是该 token 的合成 actor，不动世界 Actor。
- `-ItemName` 时操作物品的 effects（可配合 `transfer`）。
- create 会校验每个 change 的 mode 合法，并把不在 `allValidSpecKeys` 的 key 列到 `unknownKeys`（仅警告，不阻止）。
- 写世界前要取得用户当次确认；先在临时 token 上试。

## 3. 模板（templates\）

| 文件 | 内容 |
|---|---|
| `advantage-attack-1attack.json` | `flags.midi-qol.advantage.attack.all = "true"` + `flags.dae.specialDuration:["1Attack"]` + duration rounds 1：**下一次攻击优势，骰完自动过期** |
| `disadvantage-save-dex.json` | `flags.midi-qol.disadvantage.save.dex = "true"`：敏捷豁免劣势（直到删除/到期）。**实测**：挂上后 Fireball 的敏捷豁免 `saveRolls` 为 `2d20dis + 2 + 0 + 0`（[13,6] 弃 13、total 8），同场其他目标仍是 `1d20` |
| `disadvantage-attack.json` | `flags.midi-qol.disadvantage.attack.all = "true"`：攻击掷骰劣势（直到删除/到期）。**实测**：挂上后 Fire Bolt 攻击卡 `advantageMode=-1`、`2d20dis`（10/12，弃 12）→ 总值 17 |
| `aura-advantage-attack.json` | ActiveAuras 30ft 光环 `aura:"All"`、`ignoreSelf:true`，范围内 actor 获得攻击优势 |

写 effect JSON 的形状：至少 `{ name, changes:[{key,mode,value}] }`；可带 `flags`（`dae`/`ActiveAuras`）、`duration:{rounds, turns, seconds}`、`transfer`、`img`、`description`、`statuses`。

## 4. 已实测（作者，临时 token/战斗，测后已清理）

- 在临时 token 的 actor 上 `createEmbeddedDocuments("ActiveEffect", [{name, changes:[{key:"flags.midi-qol.advantage.attack.all",mode:0,value:"true"}], flags:{dae:{specialDuration:["1Attack"]}}, duration:{rounds:1}}])` → 成功，`appliedEffects` 含该 effect。
- 该 token 用 `fvtt-deputy-action.ps1` 走 `use-action`→midi 攻击：攻击卡 `advantageMode=1`、`2d20adv`（如 20/18，18 discarded）、正文 `Advantage … ADV: attack.all` → **effect 生效**。
- 同一 effect 在攻击后自动消失（`actor.effects` 为空）→ **DAE `1Attack` 过期生效**。
- 另挂 ActiveAuras aura（`isAura:true, aura:"All", radius:"30", ignoreSelf:true`）到源 token actor，把 token 解除 hidden 后微调触发 collate：范围内友军 actor 出现 `"… (In Aura)"` effect（changes 与源相同）；该友军攻击时 `advantageMode=1`、`2d20adv` 命中；把友军移出 30ft 后其 aura 副本自动消失（`effects=[]`）。
  - 注意：aura 的 collate 由 ActiveGM（世界设置 `ActiveAuras.ActiveGM` 指的在线 GM）执行；我们的 Agent 客户端可能 `CONFIG.AA.GM=false`，**效果会由用户 GM 会话同步过来**；需要给一点时间（约 1–3 秒）。hidden token 默认不参与（`remove-hidden-auras=true`）。

## 5. 边界 / 未测

- auraeffects（`system.distanceFormula` 那套）没实际数据、未测；与 ActiveAuras 二选一。
- DAE 的 `enableCondition`/`disableCondition`、`stacks`、复杂 `@` 表达式未测。
- specialDuration 的 `isSave`/`isHit`/`isDamageDealt` 等由 midi 处理的事件型时长未逐一测；`turnStart/turnEnd/combatEnd` 由 times-up 处理。
- midi 的 `grants.*`、`optional.NAME.*`、`fail.*` 等未逐一实测；写前用 allValidSpecKeys 校验，写后必回读掷骰结果。
- `transfer:true` 挂在 item 上的效果转移/装备条件未测；dnd5e 的 Enchant 活动写法未测。
- 效果写错 key 不会报错——务必先 `-DryRun` 看 unknownKeys，再打一骰看 `advantageMode`（1=优势、-1=劣势、0=正常；terms 里应有两枚 d20 且一枚 discarded）。

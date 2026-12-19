---
name: fvtt-actor-translate
version: "2.0.0"
description: |
  翻译 Foundry VTT dnd5e 人物卡（fvtt-Actor-*.json 导出文件，通常来自 Plutonium / 5etools）：把特性、法术、装备的名称与描述汉化，同时不破坏职业升级、advancement 记账与 Plutonium 重导入。触发场景："翻译这张人物卡"、"人物卡汉化"、"把 fvtt-Actor 的 JSON 翻成中文"、"Plutonium 导入的角色卡翻译"。不负责：建卡、改规则数值、翻译 compendium 包、修改 Foundry 服务器数据。
metadata:
  tags: [dnd5e, foundry-vtt, plutonium, translation]
---

# FVTT 人物卡翻译

## 三条底线

1. **不改结构。** 只写 `name` 和 `description`；`_id`、`type`、`identifier`、`source`、`levels`、
   `advancement`、`flags`（含 `flags.plutonium`）、所有数值与机制字段，一概不动。
2. **职业名、子职业名保持英文原名**（`class` / `subclass` 的 `name`）。
   Plutonium 升级靠名字全等匹配，中文名会让它找不到子职业、拉不到后续特性。
3. **先备份。** 原卡不覆盖，产物写 `.CN.json`。

可翻类型：`feat` / `spell` / `equipment` / `weapon` / `loot` / `consumable` / `container` / `tool`。
`class` / `subclass` / `race` / `background` 不动。

## 怎么翻

1. **出清单**：`node scripts\extract.js "<原卡.json>"` → `.todo.json`（每条：id、type、原名、建议译名、描述长度）
2. **逐条处理**，按类型走不同路子：
   - **法术**：查「万法大全速查表」，一页含全部法术，格式是 `护盾术Shield 一环 防护 术法 反应…`。
     `node scripts\lookup-name.js --spell --brief "Shield" "Fire Bolt"` → 一次给准。
     描述取同名词条原文，照抄排版。
   - **特性**：查对应职业页（如 `圣武士`），英文名后紧跟的就是官方译名；
     `node scripts\lookup-name.js --type feat "Lay on Hands"`。
   - **装备/物品**：直接翻，对照 `references/glossary.json` 的术语（伤害类型、学派、状态、属性、稀有度等），
     拿不准再查语料（`--type equipment`）。
3. **写回**：`node scripts\apply.js "<原卡.json>" "<原卡>.todo.json" -o "<原卡>.CN.json"`
4. **校验**：`pwsh -File scripts\compare-actor.ps1 -Original <原卡> -Translated <译卡>`，必须 0 违规。

## 术语表

`references/glossary.json`：伤害类型 13、法术学派 8、状态 15、属性 6、机制词、稀有度。
取自《玩家手册2024》正文，**不许换词**。表里没有的词按同族词类比，同一张卡内保持一致。

同名不同物不做全局统一：`Shield` 在装备里是「盾牌」，在法术里是「护盾术」——按条目类型判断。

## 语料

- 项目：https://github.com/DND5eChm/5echmweb_search
- 数据：环境变量 `DATA_JS`（或 `FIVE_E_DATA`）指向 `data.js`；搜索服务 `FVTT_RULES_URL`（默认 `http://127.0.0.1:13000`，没起就 `npm start`）
- 万法大全速查表：`topics/速查/法术速查/5E万法大全.html`（一页看完所有法术）
- 职业特性：`topics/玩家手册2024/角色职业/<职业>/<职业>.htm`

检索别贪：按全名查、一次 5–10 个词、只取需要的那一段（`scripts\passage.js "Divine Smite" --max 500`）。

## 交付

说明三件事：改了多少条、哪些是自译（语料里没有）、校验结果。
已有中文的条目默认跳过，不重复劳动。

## 已知坑

- Plutonium 的 Level Up 只升 `system.levels + 1`；先手动改等级再点按钮会跳级。
- dnd5e 4.x 的 ItemGrant 解析不到 UUID 时静默跳过，不报错。
- Plutonium 不写 `AbilityScoreImprovement`，属性提升要手动加。
- 中英混排命名（`长剑 Longsword`）对名字匹配无效——全等比较。

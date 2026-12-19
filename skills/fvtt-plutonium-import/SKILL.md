---
name: fvtt-plutonium-import
description: 在 Foundry VTT（dnd5e）里用 Plutonium 模块的公开 API 程序化导入 5e.tools 内容（怪物/法术/物品/职业等），并回读校验导入结果。当用户要求"导几只 XX 怪""从 5e.tools 拉 2024 版 XX""Plutonium 导入"或需要批量筛取怪物数据时使用。不负责：Babele/中文化、世界整体内容包安装、翻译。
metadata:
  tags: [foundry-vtt, dnd5e, plutonium, 5etools, import]
---

# Plutonium 程序化导入

## 准入

- `game.ready === true` 且 `game.user.isGM === true`
- `game.modules.get("plutonium")?.active === true`
- Plutonium 运行时数据从 5e.tools 的 CDN 拉取。**用 `fetch` 探测是否可达不可靠**（跨域无 CORS 头时会抛 `Failed to fetch`，属假阴性）。真正的判据是"能取到条目数据"（见下）。

## 核心事实：API 是两个参数

```js
await plutonium.importer.creature.pImportEntry(entry, importOpts);
//                                  ↑ 完整条目   ↑ ImportOpts 实例
```

**签名是 `(entry, importOpts)`，两个参数都必需。**

### 错误示范（会静默产生"空壳 Actor"）

```js
// ❌ 只传一个 {name, source}：Plutonium 把这个对象当成"条目本身"
await plutonium.importer.creature.pImportEntry({ name: "Goblin", source: "MM" });
```

后果不是报错，而是**建出一个看起来正常的空壳**：

| 字段 | 空壳的取值 |
|---|---|
| `name` / `img` / `prototypeToken` | 正常（连图标都配上了） |
| `flags.plutonium.source/hash` | 正常写入 |
| `system.details.cr` | `null` |
| `system.attributes.hp` | `{value: 0, max: 0, formula: ""}` |
| 六属性 | 全 `0` |
| `system.attributes.ac.value` | `5`（默认值） |
| `items.size` | `0`（没有任何 Traits/Actions） |

**这类空壳不会自己报错，必须回读字段才能发现。**

## 正确流程

```js
// 1) 拿全量条目数据（这一步同时验证了 5e.tools 可达）
const V = plutonium.salphar.Vetools;
const all = (await V.pGetAllCreatures()).monster;   // 实测 4,559 条，全来源
// 返回形如 { monster: [ {name, source, cr, hp:{average,formula}, ac, str..cha,
//                        traits, action, legendary, ...} ] }

// 2) 按 name + source 精确匹配（source 是 5e.tools 的来源代码，见下表）
const entry = all.find(c => c.name === "Goblin Warrior" && c.source === "XMM");

// 3) 导入
await plutonium.importer.creature.pImportEntry(entry, new plutonium.importer.ImportOpts({}));

// 4) 回读校验（强制）
const a = game.actors.getName("Goblin Warrior");
// 断言：cr 非 null、hp.max > 0、abilities.str > 0、items.size > 0
```

`new plutonium.importer.ImportOpts({})` 的空构造已验证可用。已知字段（按需填）：
`actor, pack, table, container, folderId, defaultOwnership, userOwnership, levels, isBatched, isDataOnly, taskRunner` 等。

## Vetools 数据源方法（静态方法，`plutonium.salphar.Vetools`）

| 方法 | 用途 | 验证状态 |
|---|---|---|
| `pGetAllCreatures()` | 全部怪物；返回 `{ monster: [...] }` | ✅ 已实测（4,559 条） |
| `pGetAllSpells()` | 全部法术；返回 `{ spell: [...] }` | ✅ 已实测（969 条；Fireball 有 PHB / XPHB 两条） |
| `pGetItems()` | 全部物品；返回 `{ item: [...] }`，条目带 `__prop`（导入时该用的 prop 名） | ✅ 已实测（6,484 条；Bag of Holding 有 DMG / XDMG 两条） |
| `pGetRaces()` | 种族 | ✅ 形状实测 2026-12-19：`{ race: [...] }` 237 条 |
| `pGetClasses()` | 职业 | ✅ 形状实测：`{ class:30, subclass:330, classFeature:677, subclassFeature:1499 }` |
| `pGetClassSubclassFeatures()` | 职业/子职特性 | ✅ 形状实测：无参调用返回与 `pGetClasses()` 相同的四类数组（30/330/677/1499）——不只是特性，也没做过滤 |
| `pGetRollableTables()` / `pGetDecks()` / `pGetVariantrules()` | 表格/牌组/变体规则 | ✅ 形状实测：`{table:2381, tableGroup:22}` / `{deck:35, card:765}` / `{variantrule:243}` |
| `pGetAdventureIndex()` / `pGetBookIndex()` | 冒险/书籍索引 | ✅ 形状实测：`{adventure:100}` / `{book:65}` |

> 以上形状是 2026-12-19 的只读探测（返回对象的 key 与条目数），**未做这些类型的实际导入**；导入前先用一条试导并回读。

## 法术 / 物品导入（已验证）

### 法术

```js
const spells = (await plutonium.salphar.Vetools.pGetAllSpells()).spell;   // 969 条
const e = spells.find(s => s.name === "Fireball" && s.source === "XPHB");
await plutonium.importer.spell.pImportEntry(e, new plutonium.importer.ImportOpts({}));
// → game.items 新增 { name: "Fireball", type: "spell", level: 3, source.book: "PHB 2024" }
```

### 物品（通用入口不在 `importer.item`）

`plutonium.importer.item` **只暴露 `pImportUnarmedStrike`**，没有通用 `pImportEntry`。通用入口走 `ChooseImporter`：

```js
const items = (await plutonium.salphar.Vetools.pGetItems()).item;         // 6,484 条
const e = items.find(i => i.name === "Bag of Holding" && i.source === "XDMG");
const importer = await plutonium.salphar.ChooseImporter.api_pGetImporter({ prop: e.__prop ?? "item" });
// 备选：api_pGetImporter({ page: "items.html" })
await importer.pImportEntry(e, new plutonium.importer.ImportOpts({}));
// → game.items 新增 { name: "Bag of Holding", type: "container", rarity: "uncommon", source.book: "DMG 2024" }
```

`ChooseImporter.api_pGetImporter({page, prop})` 要求 `page` 与 `prop` 至少给一个，返回已 `pInit()` 的 importer 实例。

> 历史教训：法术导入曾“返回 `_imported` 却没生成 Item”，当时错误结论是“接口不可用”；实际是同一个**单参数**错误。任何“接口不行”的结论都要先排除参数形状问题。

## 来源代码（source）

| 代码 | 书 |
|---|---|
| `XPHB` / `XDMG` / `XMM` | **2024 三宝书**（玩家手册/城主指南/怪物图鉴） |
| `PHB` / `DMG` / `MM` | 2014 三宝典 |
| `MPMM` | 魔邓肯礼包（Mordenkainen Presents: Monsters of the Multiverse） |
| `VGM` / `MTF` / `FTD` / `MOT` / `SCAG` / `TCE` / `XGE` | 各扩展书 |
| `PaBTSO` / `TftYP` / `KKW` / `WttHC` | 模组与短篇 |

同一名字常在多本书里出现（如 `Goblin` 在 `MM`、`Goblin Warrior` 在 `XMM`、`WttHC` 各有一条），**必须用 name + source 双条件匹配**。

## 验收（每次导入后必做）

```
✅ name、type(应为 npc)、img
✅ system.details.cr 非 null 且符合预期
✅ system.attributes.hp.max > 0，formula 非空
✅ system.attributes.ac.value 合理（不是默认 5）
✅ system.abilities.*.value 非全 0
✅ items.size > 0，且 items 名字能对上 Traits/Actions
```

任一不满足 → 判定为失败，**不要把它说成"导入成功"**，也不要靠"没报错"当结论。

## 禁止事项

1. 禁止单参数调用 `pImportEntry`（必然产生空壳）。
2. 禁止"猜签名 + 试一次 + 没报错就宣布成功"。先读实现（`modules/plutonium/js/Bundle.js`，方法名未被压缩，可检索 `pImportEntry(` 的调用点）或先回读字段。
3. 禁止批量导入整个图鉴（4,559 条）进世界；**先筛候选 → 给用户确认 → 再导**。
4. 失败时不要重复导入；先 `game.actors` 查同源条目，避免留下多个同名空壳。
5. `browser_evaluate` 的返回值必须是可结构化克隆的纯数据。导入返回对象可能含循环引用，**只返回你自己整理过的原始值**（否则整次调用报 `An object could not be cloned`，而写入其实已经完成）。
6. 不要在导入失败后自行删除世界文档；把清单交给用户决定。

## 已知坑

- **写入已发生但返回值克隆失败**：报错信息与写入结果无关，事后必须查 `game.actors` 确认到底有没有建成、建了几条。
- **图标走 `cdn.5e.tools`**：`img` 可能是外链（`https://cdn.5e.tools/...`），`prototypeToken.texture.src` 可能被改写成 `assets/srd5e/...`。若玩家端加载不到图，是取图链路问题，不是导入失败。
- **怪物与角色卡不同**：Plutonium 导入的怪物不带 advancement 记账，后续升级/改动走世界文档本身。
- **重复导入**：同名同源会再建一份，不会自动替换；先查重。

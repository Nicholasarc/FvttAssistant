---
name: fvtt-dnd5e-data-model
description: dnd5e 5.x 数据模型的写入/读取陷阱速查：SetField 必须传数组、ActivityCollection 不能用 Object.keys 读、NPC 不支持 flat AC、activities 写法与克隆模板法。当在 Foundry 里手写系统字段、造自定义怪物/物品，或"写了但读回来是空"时使用。
metadata:
  tags: [foundry-vtt, dnd5e, data-model, activity, 排错]
---

# dnd5e 5.x 数据模型陷阱

> 基于 Foundry 13.351 + dnd5e 5.3.3 实测。每条都附带"看错了会怎样"，因为**这套系统最坑的地方是静默丢弃，不报错**。

## 1. 写入后"读回来是空"的三类误判

### 1.1 `system.traits.dr/di/ci.value` 是 `SetField`

```js
// ❌ 传对象：静默丢弃，无报错，读回来 size=0
await actor.update({ "system.traits.di.value": { fire: true, poison: true } });

// ✅ 传数组
await actor.update({ "system.traits.di.value": ["fire", "poison"] });
await actor.update({ "system.traits.dr.value": ["cold"] });
await actor.update({ "system.traits.ci.value": ["poisoned"] });
```

校验：

```js
const t = actor.system.traits;
[...t.di.value]   // → ["fire","poison"]；SetField 用展开读，JSON.stringify 会显示 {}
```

字段类型确认：`actor.system.schema.fields.traits.fields.di.fields.value.constructor.name === "SetField"`

### 1.2 `item.system.activities` 是 `ActivityCollection`，不是普通对象

```js
// ❌ Object.keys 永远返回 []（集合是类实例，数据在内部），会误判"活动没写进去"
Object.keys(item.system.activities).length;

// ✅
const acts = item.system.activities.toObject();     // 普通对象
const list = Object.values(acts);
item.system.activities.size;                        // 数量
```

> 自我踩坑记录：因为这条误判，一度得出"活动写入失败"的结论，而 `item._source.system.activities` 里其实早就有数据了。**怀疑写入失败前，先确认自己读的方式对不对**（读 `_source` 对照一次）。

### 1.3 NPC 没有 flat AC

结构化工具会直接拒绝：`INPUT_INVALID: Actor does not use flat AC`。NPC 的 AC 走原生 API：

```js
await actor.update({ "system.attributes.ac.flat": 13, "system.attributes.ac.calc": "flat" });
```

## 2. 自定义怪物的字段分布（图/表 → 数据）

| 卡面信息 | 数据路径 | 备注 |
|---|---|---|
| 体型 | `system.traits.size` | `tiny/sm/med/lg/huge/grg` |
| 生物类型 | `system.traits.type` = `{value:"fiend", subtype:"demon"}` | |
| 抗性/免疫/状态免疫 | `system.traits.dr/di/ci.value` | **数组**（见 1.1） |
| 感官 | `system.attributes.senses.ranges.darkvision` | 被动察觉由 `system.skills.prc.passive` 派生 |
| 语言 | `system.traits.languages = {value:["common","orc"], custom:"艾瑞达语"}` | 非标准语言走 `custom` |
| 技能熟练 | `system.skills.ste.value = 1` | 不要写 `ability`，系统默认 |
| 挑战等级 | `system.details.cr` | XP 自动派生 |
| HP 公式 | `system.attributes.hp.formula` | 如 `"6d4 + 6"` |

## 3. 造 attack 类的正确姿势：克隆真实 activity

**不要自凭证手写 activity 对象**——字段多且缺一个就可能整条静默丢弃。做法是**从同版本合集里的怪物克隆**再改：

```js
// 取模板：SRD 哥布林的短弓（ranged weapon attack，结构合法）
const pack = game.packs.get("dnd5e.monsters");
const idx = await pack.getIndex({ fields: ["name"] });
const gob = await pack.getDocument(idx.find(e => e.name === "Goblin")._id);
const act = foundry.utils.deepClone(
  Object.values(gob.items.find(i => /shortbow/i.test(i.name)).toObject().system.activities)[0]
);

// 改成法术远程攻击 + 火焰伤害
act.attack.ability = "cha";                                       // 命中 = CHA mod + PB（自动算）
act.attack.type = { value: "ranged", classification: "spell" };
act.damage = { includeBase: false, critical: { bonus: "" },
               parts: [{ number: 2, denomination: 6, bonus: "", types: ["fire"] }] };
act.range = { value: "30", units: "ft", special: "", override: false };
act.activation = { type: "action", value: 1, condition: "", override: false };
act.consumption = { targets: [], scaling: { allowed: false, max: "" }, spellSlot: false };

// 随条目一次创建
await actor.createEmbeddedDocuments("Item", [{
  name: "邪能火焰箭", type: "feat",
  system: { description: { value: "<p>…</p>" }, type: { value: "monster", subtype: "" },
            activities: { [act._id]: act } }
}]);
```

- **被动特性**（如魔法抗性）：`feat` + 空 `activities`，卡面自动进「特性」区
- **有动作的条目**（如多重攻击）：`feat` + `utility` activity（activation `action`）
- **有攻击的条目**：`feat` + `attack` activity
- 命中加值**不要写死**：`attack.bonus` 留空 + `attack.ability` 设属性，系统按 `属性调整 + 熟练` 算（本例 CHA+2 + PB+2 = +4）

## 4. 场景坐标：背景图有 padding 偏移（画墙/摆 Token 必查）

**图片像素坐标 ≠ 场景坐标。** Foundry 给场景加 25% padding，背景图在场景空间里是偏移的：

```js
canvas.dimensions.sceneRect   // { x: 250, y: 400, width: 1000, height: 1568 }  ← 实测
// 图片像素 (px,py) → 场景坐标 (sceneRect.x + px, sceneRect.y + py)
```

症状：按图描点写出的墙/Token 会整体平移约 1/4 张图，看起来像“坐标全错”。

正确写法：

```js
const ox = canvas.dimensions.sceneRect.x, oy = canvas.dimensions.sceneRect.y;
await scene.createEmbeddedDocuments("Wall", [{ c: [x1 + ox, y1 + oy, x2 + ox, y2 + oy], move: 20, sight: 20, sound: 20 }]);
```

墙的默认字段（同世界取一份现成墙来拷，别自己猜）：`{ c, move: 20, sight: 20, sound: 20, light: 20, door: 0, ds: 0, dir: 0, threshold: {...}, animation: null, flags: {} }`。

## 5. 从地图图片自动描墙：可行的流水线与它的极限

跑通的流程（精度约 ±2–3 px）：

1. 建“建材”掩码：`!green && ((b > g+2 && b > r+8) || (r > b+15 && luma < 135)) && luma < 175`
   （蓝灰石材 + 棕木地板；排除青绿岩壁、羊脂纸亮暖色）
2. 降采样到 2 px 网格 + 闭运算（膨胀→腐蚀）去噪
3. Marching Squares 提轮廓 → 链化成折线 → RDP 简化（eps≈1.2，即 ~2.4 源像素）
4. 按多边形面积过滤（太小的是噪点；**太大的往往是「岩壁+建筑」合并且廓，要单独处理**）
5. 加上 `sceneRect` 偏移写入 Wall

已知极限（实测）：

- 墙体与蓝地砖同色时，颜色阈值分不开“墙”与“地面”；
- 岩壁与建筑的深色描边是同一管黑，会被合成一个大轮廓；
- **拿不到门**，也没有“这面墙该不该挡视线”的语义；
- 想真正准确，还是得用 Dungeondraft/UVTT 源文件，让 Foundry 原生导入墙+光+门。

## 6. 铁律

1. 写入后**用 `_source` 与 `system` 两边对照**再下"失败"结论。
2. 集合类字段一律用 `toObject()` / 展开 / `.size` 读，不用 `Object.keys`。
3. 值域字段先查 `constructor.name`（SetField / ArrayField / TypedObjectField），再决定传参形状。
4. 结构复杂的内嵌文档（activities、effects、advancement）优先**从同版本合集克隆 + 改字段**，不手写。
5. 字段写进去但 `system` 里看不到时，先怀疑"读取方式错"，再怀疑"写入被丢弃"。

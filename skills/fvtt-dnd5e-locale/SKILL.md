---
name: fvtt-dnd5e-locale
description: 诊断 Foundry VTT（dnd5e）世界的中文化状态：界面语言为什么还是英文、合集条目名为什么还是英文、Babele 有没有装上翻译数据、语言 key 是否匹配。当用户问"界面还是英文""合集没翻译""Babele 是不是坏了""语言选哪个"时使用。只做诊断与配置判断，不做内容翻译。
metadata:
  tags: [foundry-vtt, dnd5e, babele, i18n, 中文化]
---

# dnd5e 世界中文化诊断

## 两条独立的链路（别混为一谈）

| 链路 | 影响什么 | 数据来源 | 修复方式 |
|---|---|---|---|
| **A. 界面语言（i18n）** | 卡面标签：生命值/技能/护甲… | 模块的 `languages[].path` 语言文件 | 选对语言档（语言 key 必须与模块声明一致） |
| **B. 合集内容（Babele）** | 怪物 Traits/Actions、法术描述等条目正文 | Babele 的翻译数据源 | 需要真的安装翻译数据；换语言档**无效** |

**关键认知：A 修好不代表 B 会好。** 两件事必须分别验证。

## 链路 A：界面语言

### 语言 key 必须与模块声明完全一致

社区常见中文化模块**都只声明 `lang: "cn"`**（不是 `zh-CN`）：

```json
"languages": [ { "lang": "cn", "name": "中文", "path": "cn.json" } ]
```

实测样本：`5e_chn`（dnd5e 系统）、`foundry_chn`（核心）、`zzz_mod_chn`（模块）三者**全部是 `cn`**。

后果：客户端语言设成 `zh-cn` 时，这些文件**一个都不会被加载**，dnd5e 界面就会保持英文。

### 诊断脚本

```js
// 1) 当前客户端语言
game.i18n.lang

// 2) dnd5e 的词典到底加载了没（"DND5E" 命名空间存在才算加载成功）
Object.keys(game.i18n.translations ?? {})

// 3) 关键标签实际渲染结果
["DND5E.HitPoints","DND5E.Skills","DND5E.Proficiency","DND5E.Speed","DND5E.Armor"]
  .map(k => k + " => " + game.i18n.localize(k))
```

判读：

- 输出里出现 `"Hit Points"`/`"Skills"` → 走的是英文，链路 A 未生效
- `game.i18n.translations` 里没有 `DND5E` 命名空间 → dnd5e 语言文件根本没加载
- `localize()` 原样返回 `DND5E.SavingThrows` 这类键名 → 该键在语言文件里**缺失**（覆盖率不足，不是加载失败）

### 覆盖率也要查

语言文件常常滞后于系统版本，**缺失的键会回落成原始键名**，于是卡面出现"中文 + 英文 + 裸键名"三态混排。

```js
const cn = await (await fetch("modules/5e_chn/cn.json")).json();   // 路径按实际模块改
Object.keys(cn).length                                            // 中文词条数
// 与系统的英文词条数比较：遍历 systems/dnd5e/lang/en.json 叶子节点
```

实测参考值（某世界，dnd5e 5.3.3）：中文 **1,367** 条 vs 英文 **3,576** 条，覆盖约 **38%**，`DND5E.SavingThrows`、`DND5E.Weapons` 等卡面常用键缺失。

### 修法

在 Foundry **设置 → 配置设置 → 语言** 里选**模块声明的那一档**（`cn`），不是看起来更"标准"的 `zh-CN`。改完必须重载客户端。

## 链路 B：合集内容（Babele）

### Babele 2.9.x 的 API 变了

旧代码里的 `game.babele.translations` **已被移除**，用它判断"Babele 坏了"是错的归因。现在的判据：

```js
game.babele.version
game.babele.isTranslated("dnd5e.monsters")        // 布尔，权威判据
game.babele.cacheDiagnostics()                    // 结构化诊断
// 关注：language / translationFileCount / mappingFileCount /
//       translatedCollectionCount / registeredSources
game.babele.sourceDiagnostics()
```

### 判读

| 现象 | 含义 |
|---|---|
| `isTranslated(...) === false` | 该合集没有翻译数据 |
| `translationFileCount: 0` 且 `mappingFileCount: 0` | **一个翻译源都没注册** |
| `registeredSources: [{name:"directory"}]` | 只有 Babele 内置的目录源，没有模块供源 |
| `setting babele.directory === ""` | 目录源本身也是空的 |

同时侧面验证：读合集索引看名字是否已本地化。

```js
const p = game.packs.get("dnd5e.monsters");
[...await p.getIndex()].slice(0,4).map(e => e.name)   // 仍是英文 → 未翻译
```

### 常见误判：语言包 ≠ 合集翻译

检查模块实体，很多"Translation: 中文"模块**只提供界面词条**：

```
modules/5e_chn/
├── cn.json        ← 只有界面词条
└── module.json    ← 无 packs、无 esmodules、无 babele 依赖
```

如果 `module.json` 里没有 `packs`、没有 Babele 依赖声明、目录里只有一个语言文件，那它**从来就没打算翻译合集内容**。合集翻译需要另一套数据（Babele 翻译文件/映射文件，或直接是带中文的合集包）。

### 修法（三选一）

| 方案 | 做法 | 代价 |
|---|---|---|
| A 不修 | 接受"界面中文 + 合集英文" | 0，但长期中英混杂 |
| B 装合集翻译数据 | 把 Babele 翻译/映射文件放进数据目录，并让 `babele.directory` 或模块供源指过去 | 需要与 dnd5e/Babele 版本匹配，版本一变容易失效 |
| C 绕过 Babele | 需要中文的条目直接用结构化工具写成世界 Item/Actor（内容本身即中文） | 逐条做，但不依赖运行时翻译 |

## 报告纪律

1. 先说清是 A 还是 B，**不要用一条结论覆盖两个链路**。
2. 只报实测值（`isTranslated`、词条数、实际 `localize()` 结果），不要从模块名或文件名推断"应该是中文"。
3. 覆盖率不足导致的中英混排，要指出**具体缺哪些键**，而不是笼统说"翻译不全"。
4. 未经实测的推断必须标注为推断。

---
name: fvtt-encounter-design
description: 在 Foundry VTT（dnd5e 2024）里从零设计并摆放一场战斗遭遇：算 XP 预算、选怪、用 Plutonium 导入数据卡、按地图规划敌对 token 站位、写 GM 日志并回读校验。当用户说“布置一下战场”“布怪”“设计一场遭遇”“来一队敌人应对 N 名 X 级”“安排一场中等/困难战斗”时使用。不负责实跑战斗（用 fvtt-combat-dm）。
---

# FVTT 遭遇设计与布怪（dnd5e 2024）

## 适用与边界

- **触发**：用户要设计/布置一场战斗遭遇，或在场景里摆敌人、算遭遇难度、选怪物组合。
- **不负责**：战斗代操（`fvtt-combat-dm`）、人物卡翻译（`fvtt-actor-translate`）、画地图/描墙。
- **规则版本**：默认 **2024**；如果用户明确要 2014，另一套预算算法（多怪倍数），不要混用。先问/确认。
- **前置必读**：`fvtt-arcanedesk-local`（连接/调试约定）、`arcane-cli-shared`（写前确认与错误处理）。导入怪物前读 `fvtt-plutonium-import`；手写 Actor 字段前读 `fvtt-dnd5e-data-model`。
- **交付**：Actor + 场景 Token + GM Journal + 本地记录。未获明确要求时**不开战、不掷先攻、不改玩家卡/已有 token**。
- 参考：`references/2024-dmg-encounter-budget.md`（2024 预算表）。本 skill 的脚本在 `scripts\`（下用 `<s>` 指代）。

## 连接与命令约定

- 连接参数来自项目根 `.fvtt-assistant.json`（`cdpPort` / `profile` / `targetUrl`），见包根 `config.example.json` 与 `fvtt-arcanedesk-local`。
  手动 CLI：`arcanedesk-cli --port <cdpPort> --profile <profile> --target-url <targetUrl> <cmd>`；多个 tab 用 `--target-id`。
- `debug-eval` 需要 `ARCANE_FVTT_DEBUG_EVAL=1` 与 `ARCANE_FVTT_ORIGIN=<origin>`（`fvtt-deputy-dm/scripts/deputy-common.ps1` 会按配置设好）。
- 脚本参数里的 `--arg '<json>'` 是 JSON；`--script @<文件>` 传脚本；`debug-eval` 脚本是 **async 函数体**、用 `return` 返回可 JSON 化的值、可直接用 `arg`。
- 工作草稿/截图放 stateDir（默认 `.fvtt-assistant/state`）或你自定的本地目录；**不要把某个世界的对局/截图写进可分发 skill**。

## 0. 只读侦察（先做，别先想怪）

```powershell
arcanedesk-cli @c doctor
arcanedesk-cli @c scene-snapshot      # active 场景 id/宽高/网格/已有 token
arcanedesk-cli @c combat-snapshot     # 当前有没有战斗
arcanedesk-cli @c actor-search --limit 100
```

1. **当前激活场景**是不是用户要的那张；已有多少 Token（别删/盖别人的怪）。
2. **战斗状态**：有 active combat 时不要顺手动它。
3. **世界角色**：有没有对应等级/人数的角色卡；没有就别伪造 PC。
4. **现有遭遇资产**：`game.folders`/`game.actors` 可能有可复用的怪物；先查再导入。
5. 场景参数一次性读回（debug-eval 函数体）：

```js
const d = canvas.dimensions;
return { size: d.size, distance: d.distance, columns: d.columns, rows: d.rows,
         sceneX: d.sceneX, sceneY: d.sceneY, sceneRect: d.sceneRect, grid: d.grid };
```

## 1. 先算预算（决定“能不能选”）

查 `references/2024-dmg-encounter-budget.md`。核心：

```
总预算 = 该等级、该难度的人均 XP × 队伍人数
```

- 2024《城主指南》：把每个生物的 XP 从预算里**直接减掉**，尽量花满但不要超；**不加多怪倍数**。
- 先列 2–3 个候选组合（总 XP / 总 HP / 每轮伤害）再选；别只看 XP——群体优势光环、成堆豁免控制、高 AC 高 HP boss + 小怪都要打折扣；注意玩家阵营的伤害抗性/免疫。
- 不知道队伍配置（职业、等级、资源、魔法物品）就问，或按标准假设并在日志注明。

## 2. 选型：先宽后窄，别一开始读 500 只

### 2.1 数据源工具（需要 Plutonium 模块 + Vetools API）

```powershell
# 候选清单（紧凑文本 name | CR | HP | AC | type）
arcanedesk-cli @c debug-eval --script "@<s>\vetools-candidates.js" --arg '{"minCR":2.5,"maxCR":6}' --timeout 120000
# 短名单的详细数据卡特性
arcanedesk-cli @c debug-eval --script "@<s>\vetools-monster-text.js" --arg '{"names":["Werebear","Werewolf"]}' --timeout 180000
```

- `plutonium.salphar.Vetools.pGetAllCreatures()` 返回 `{ monster: [...] }`；条目含 name/source/cr/hp/ac/speed/attributes/actions 等。
- 只读短名单；CR 范围收窄过滤；每次 dt 输出注意 `--timeout`。

### 2.2 中文译名（可选）

- 若本机有《5E 不全书》语料（`FIVE_E_DATA` 指向 `data.js`）：`node "<s>\search-5e.js" "狼人|Werewolf" 4 60 120`。
- 用中文名做 Actor/Token 名；英文 source/hash 保持不动（Plutonium 重导入依赖）。

### 2.3 取舍标准

- 2–3 种数据卡最好记；敌人数超过队伍人数 2 倍时掺些弱怪。
- 看角色覆盖：前排/远程/控制/机动；看互动与组合效果，别叠到爆炸。
- **不要凭记忆**：2024 数据卡和 2014 差别很大，一切以读到的数据卡为准；不同来源的卡别硬说成 2024 重制。

## 3. 导入并准备 Actor

### 3.1 Plutonium 导入（两参数 + 回读）

```powershell
arcanedesk-cli @c debug-eval --script "@<s>\import-monsters.js" --arg '{"names":["Werebear","Werewolf"],"source":"XMM"}' --timeout 300000
```

要点（详见 `fvtt-plutonium-import`）：

- `await plutonium.importer.creature.pImportEntry(entry, new plutonium.importer.ImportOpts({}))` —— **两个参数**，单参数静默产出空壳。
- 导入前按 `flags.plutonium.source + hash` 查重（hash ≈ `encodeURIComponent(name.toLowerCase()) + "_" + source.toLowerCase()`）。
- 回读断言：CR 非 null 且符合预期、HP max > 0、六维非 0、AC 合理、`items.size > 0`、物品有 activities。
- 别批量导入整个图鉴；失败/重复先回读 `game.actors`，别自动重导。

### 3.2 改名、归文件夹、按形态定体型

用一次 debug-eval 做（示例，按实际文件夹名/actor 改）：

```js
let folder = game.folders.find(f => f.type === "Actor" && f.name === "<遭遇名>");
if (!folder) folder = await Folder.create({ name: "<遭遇名>", type: "Actor", sorting: "a" });
await game.actors.get("<actorId>").update({
  name: "<中文名>", folder: folder.id,
  "system.traits.size": "lg",
  prototypeToken: { name: "<Token 名>", width: 2, height: 2, disposition: -1 }
});
```

- 新遭遇单独建 Actor 文件夹；别混进「Creatures」或别的战役文件夹。
- name 改后 `game.actors.getName(old)` 失效，后续用 id。
- 形态/体型影响：若数据卡是变形/混合形态，按实际形态同步 `system.traits.size` 与 Token width/height（2×2 之类）。
- **别用点路径改导入的 `activity.damage.parts`**（实测会触发 Midi validation error 甚至丢字段）；遇到“卡面由 DM 选类型”的怪，安全的做法是只写抗性/免疫等 traits，把选择写进 GM 日志让 DM 结算时手选；若 activity 已坏，删掉该 Actor 重导。
- 不同来源的变体：用候选脚本全源搜；按各自来源/CR 累加 XP 并在日志注明。

## 4. 地图站位：先画网格，再写坐标

### 4.1 读图与网格

1. 从场景文档取背景：`canvas.scene.background.src`（相对 Foundry data 路径）→ 用当前 `targetUrl` 的 origin 下载到 stateDir。
2. 用带 Pillow 的 python 跑网格标注：

```powershell
& $py "<s>\grid_preview.py" <bg> <out-grid.png> --grid <size> --cols <cols> --rows <rows> --width 1400
# 局部细看： --crop c0,c1,r0,r1 （1-based 列行范围）
```

3. 用 `read_image` 看网格图：找空地（避开屋顶/河/密林）；标队伍入场方向。

### 4.2 坐标几何

- Token 的 `x,y` 是左上角像素；`width,height` 是格数；1 格 = `size` px。
- 覆盖列 `c..c+w-1`、行 `r..r+h-1`（1-based 格）时：无偏移场景 `x=(c-1)*size`，`y=(r-1)*size`；有 padding 用 `sceneRect` 换算（见 `fvtt-dnd5e-data-model`）。
- 大 Token（2×2 等）左上角 = 它覆盖的第一格左上角；中心 = x+w*size/2。

### 4.3 摆位思路

- 组一个**可读的阵型**：前排/坦克压中路；远程站掩体/屋顶旁；冲锋手侧翼有直线；伏兵藏侧后；普通敌人之间相距 ≤ 20ft 以互相支援（光环条件看数据卡，有时要 5ft 内）。
- 别把 Token 放屋顶/河里；hidden token 的战后表现未验证，用请自测并注明。

### 4.4 创建与微调

```powershell
$tok = @{ actorId='<id>'; name='<name>'; x=1500; y=1500; width=1; height=1; disposition=-1 } | ConvertTo-Json -Compress
Set-Content .tmp\token.json $tok -Encoding UTF8
arcanedesk-cli @c create-token --profile foundry --json '@.tmp\token.json' --timeout 60000
```

- `create-token` 以 actor.prototypeToken 为底合并字段；`actorLink:false` 时同名多只独立 HP。
- 批量建 token：debug-eval 里 `foundry.utils.mergeObject(actor.prototypeToken.toObject(), {...}, {inplace:false})` 拼 docs 后 `scene.createEmbeddedDocuments("Token", docs)`。
- 同位置微调用 `canvas.scene.updateEmbeddedDocuments("Token",[{_id,x,y}])`；更新后**另起一次**读取回读（同一脚本里可能还是旧值）。
- 预览：`await canvas.pan({x,y,scale})` + `arcanedesk-cli @c screenshot --out .tmp\encounter.png`；`read_image` 看效果。截图/pan 只改本机视图，不改数据。
- 重叠自检：任意两只 token 的像素矩形相交即重叠（边贴边不算）；`validate-encounter.js` 含此检查。

## 5. 写 GM 日志（侧栏可查，玩家不可见）

用 debug-eval 建 `JournalEntry`（可带 pages）：

```js
const j = await JournalEntry.create({
  name: "【GM】<遭遇名>｜<队伍描述>·<难度>",
  pages: [{ name: "遭遇总览", type: "text", text: { format: 1, content: html } }]
});
```

- 默认 ownership 只有 GM；不要建玩家可见版（剧透 CR/HP/特性）。
- 内容：总览（对象/难度/场景/预算公式/每只怪 Token 名·数据卡·CR·XP·HP·AC·位置分工）；规则版本说明；战术；数据卡特有后果；降/升难度选项；可朗读开场描述；数据来源。
- 修改 page：`await j.pages[0].update({ "text.content": newHtml })`。

## 6. 验收、记录、汇报

```powershell
arcanedesk-cli @c debug-eval --script "@<s>\validate-encounter.js" --arg '{"journalId":"<journalId>"}' --timeout 60000
```

逐条断言：token 数 = 计划；名字/actorId 对；无重叠；在场景内；disposition:-1；hidden 符合预期；HP 满；AC/CR 正确；Actor items/activities 非空；journal 页数；若没开战 `game.combat === null`。

- 本地记录（放你自己的笔记目录，不写回 skill）：预算、构成表、摆位、全部 id、坐标表、校验结果、截图路径、回滚点。
- 截图：原始截图裁剪 + 用 Pillow 标注名称/CR/HP/AC（可由 `canvas.pan` 的 x,y,scale 与 devicePixelRatio 换算）。
- 最终回复：结论一句话；敌人表；特色打法 2–3 条；写了什么/没动什么；规则版本提醒；文件链接。

## 7. 效率清单

1. 先问/假设：规则版本、队伍职业等级资源（不知道就注明假设）。
2. 先查世界（已有 Actor/folder），再查图鉴。
3. 候选只看 4–8 只；别逐只问。
4. 合并调试调用；写后单独回读（`after` 立即读可能旧值）。
5. 不省验证：截图、重叠、activity 检查各一次。

## 8. 已验证 / 未验证

- 作者实测过：vettools 候选/详情、Plutonium 导入与回读、批建 Token、Journal 创建/更新、pan+screenshot+网格图、validate-encounter、无重叠检查（具体战役记录请自行保存，不在本包内）。
- 未验证：hidden:true 伏兵的开战后表现；非激活场景直接 create-token；导入的 Actor 实战跑一轮（另用 fvtt-combat-dm）；每版 dnd5e 字段可能变动，换版本先自测。

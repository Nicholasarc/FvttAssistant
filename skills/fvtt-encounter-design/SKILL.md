---
name: fvtt-encounter-design
description: 在 Foundry VTT（dnd5e 2024）里快速布场或从零设计战斗遭遇：优先使用 fvtt-dm 薄 CLI（scene / actors / encounter budget / token spawn / journal）零临时脚本完成现有 Actor 选型、XP 预算校验、防呆批量布场与回读验收；仅在需要导入新怪时走 Plutonium。当用户说“布置一下战场”“布怪”“从现有 actor 里选”“设计一场遭遇”“来一队敌人应对 N 名 X 级”“安排一场中等/困难战斗”时使用。不负责实跑战斗（用 fvtt-combat-dm）。
---

# FVTT 遭遇设计与布场（dnd5e 2024）

## 0. 先分两档路径（严防过度交付与上下文爆炸）

| 路径 | 适用场景 | 必做步骤 | **禁止默认做**（除非用户明确要求） |
|---|---|---|---|
| **A. 快速布场（Quick Stage，默认）** | “从现有 Actor 里选并布场”“摆一队怪和冒险者”“快速安排遭遇” | 1. `fvtt-dm scene [--ascii]`<br>2. `fvtt-dm actors`<br>3. `fvtt-dm encounter budget`<br>4. `fvtt-dm token spawn --dry-run` → 确认后执行 | **不写** GM Journal、**不写**本地 `.md`、**不画** Pillow 标注图、**不反复**截屏精修、**不写** `.tmp/*.js` |
| **B. 完整设计（Full Design）** | “从零设计一场遭遇”“导入新怪”“写备团日志/出预览图” | 在 A 基础上按需追加：Plutonium 导入（§3）→ `fvtt-dm journal create`（§5）→ `fvtt-dm scene capture`（§4.3） | 未获明确要求时同样**不开战、不掷先攻、不改玩家卡/已有 Token** |

> **上下文与性能硬规则**：
> - **优先使用 `fvtt-dm` 薄 CLI**（免 PATH 兜底：`node <fvtt-combat-dm>\scripts\fvtt-dm.mjs`），直连 CDP 单 WebSocket、毫秒级响应、零 `.tmp/*.js` 临时脚本。
> - **严禁全量拉取 `game.actors` 原始 JSON**！永远用 `fvtt-dm actors`（每条仅 ~80 字节，自带 CR/XP 与 `!ANOMALY` 异常标记）。
> - **坐标系全局统一**：全部命令均使用 **0-based `(col, row)` 格坐标**（`x = col * gridSize`, `y = row * gridSize`），可玩区域由 `fvtt-dm scene` 直接给出 `playable=cols:min..max rows:min..max`。
> - 写世界前向用户展示摘要并取得**当次**确认（除非用户指令已明确授权直接布置）；规则版本默认 **2024 DMG**（不加多怪倍数），见 `references/2024-dmg-encounter-budget.md`。

---

## 1. 快速布场标准 4 步（目标：30 秒内完成、0 临时 JS）

### 第 1 步：只读看场景与可玩格网

```powershell
fvtt-dm scene          # 场景名/格大小/0-based 可玩行列范围/已有 Token/墙体数/战斗状态
fvtt-dm scene --ascii  # 附加紧凑 ASCII 格网（.=空地 #=墙 F=友 H=敌 N=中立），不需下载底图
```

确认：当前场景对不对、有没有残留战斗、哪些格子已有 Token 或墙体。

### 第 2 步：紧凑查现有 Actor（带自动异常标记）

```powershell
fvtt-dm actors --type character                     # 看全部冒险者（等级/职业/当前HP/AC/异常）
fvtt-dm actors --type npc --min-cr 0.5 --max-cr 6   # 按 CR 范围筛现有怪物（附 2024 XP 与体型）
fvtt-dm actors show "熊人（断掌）"                   # 仅对 1-2 只短名单怪看精简招式/豁免/抗性
```

- 自动标出 `ANOMALY`（如 `hp_gt_max`、`huge_temp_hp`、`extreme_ability`、`zero_speed`、`test_name`、`no_activities`），一眼避开测试卡或异常卡。
- **不要**跑 `arcanedesk-cli actor-search` 或手写脚本 dump 全量 Actor JSON。

### 第 3 步：校验 2024 遭遇预算

```powershell
# 直接读取 Foundry 里的队伍角色和候选怪，自动算 2024 预算 + 残血/异常预警：
fvtt-dm encounter budget --party-actors "伊芙,布琳,雷恩" --monsters "熊人（断掌）,狼人（灰鬃）,恐狼,恐狼" --difficulty moderate
# 或纯离线快算（不连 CDP）：
fvtt-dm encounter budget --party 6,6,6 --crs 5,3,1,1 --difficulty moderate
```

- 2024 DMG：把每个生物的 XP 直接加总，尽量贴近但不要超预算；**不加多怪倍数**。
- 留意输出的 `WARN`（例如全队残血 `<70% HP`、个体濒危 `<25% HP`、怪物数超过队伍 2 倍）。

### 第 4 步：防呆批量部署与自动验收

把待放列表写成小型 JSON 文件（或单只直接传 `--actor --col --row`），先 `--dry-run` 预检再落盘：

```json
[
  { "actor": "雷恩", "col": 14, "row": 15 },
  { "actor": "布琳", "col": 12, "row": 15 },
  { "actor": "伊芙", "col": 10, "row": 15 },
  { "actor": "熊人（断掌）", "col": 22, "row": 14, "disposition": -1 },
  { "actor": "狼人（灰鬃）", "col": 25, "row": 12, "disposition": -1 },
  { "actor": "恐狼", "name": "恐狼（追风）", "col": 20, "row": 11, "disposition": -1 },
  { "actor": "恐狼", "name": "恐狼（嗅影）", "col": 20, "row": 17, "disposition": -1 }
]
```

```powershell
# 预检：解析 Actor + 校验越界 + 校验新旧重叠 + 提示跨墙，零写入
fvtt-dm token spawn --file .fvtt-assistant\state\deploy.json --dry-run
# 正式创建：自动使用 actor.getTokenDocument() 绑定 actorId + 自动回读验收 + 打印一键回滚命令
fvtt-dm token spawn --file .fvtt-assistant\state\deploy.json
```

常用配套命令：
```powershell
fvtt-dm token update --id <tokenId> --col 21 --row 16   # 微调单个 Token 位置（同样防重叠/越界）
fvtt-dm token remove --ids <id1,id2,...>                # 按 spawn 打印的 ROLLBACK 一键回滚
fvtt-dm token validate                                  # 随时全场景体检（重叠/越界/未绑定/combat）
```

> **绝对禁止手写 `actor.prototypeToken.toObject()` 拼 Token**：Foundry v13 里 `prototypeToken.toObject()` **不含 `actorId`**，会批量造出未绑定 Actor 的空壳 Token。务必使用 `fvtt-dm token spawn`（内部走 `await actor.getTokenDocument(overrides)` 并强制写入 `actorId`）。

---

## 2. 完整设计扩展：图鉴选怪与 Plutonium 导入（仅当现有 Actor 不够时）

前置必读：`fvtt-arcanedesk-local`、`fvtt-plutonium-import`、`fvtt-dnd5e-data-model`。本 skill 辅助脚本在 `scripts\`（下用 `<s>` 指代）。

### 2.1 候选清单与短名单（需要 Plutonium + Vetools）

```powershell
# 候选清单（紧凑文本 name | CR | HP | AC | type），CR 范围先收窄
arcanedesk-cli @c debug-eval --script "@<s>\vetools-candidates.js" --arg '{"minCR":2.5,"maxCR":6}' --timeout 120000
# 短名单（只看 4-8 只）的详细特性
arcanedesk-cli @c debug-eval --script "@<s>\vetools-monster-text.js" --arg '{"names":["Werebear","Werewolf"]}' --timeout 180000
```

- 中文译名（若部署了 5E 不全书）：优先用 `fvtt-dm rules "狼人"`，或 `node "<s>\search-5e.js" "狼人|Werewolf" 4 60 120`。

### 2.2 Plutonium 导入与归档

```powershell
arcanedesk-cli @c debug-eval --script "@<s>\import-monsters.js" --arg '{"names":["Werebear","Werewolf"],"source":"XMM"}' --timeout 300000
```

- 导入必须双参数 `pImportEntry(entry, new ImportOpts({}))`；导入后立刻用 `fvtt-dm actors --search "<名>"` 核对 CR/HP/AC/items/activities 无 `ANOMALY`。
- **别用点路径改导入的 `activity.damage.parts`**（会触发 Midi validation error）；若 activity 损坏，删掉重导。

---

## 3. 阵型思路与可选截屏预览

- **阵型**：前排压中路、远程站后排/掩体旁、冲锋手走侧翼；怪物聚太紧（≤20ft）容易吃一发火球，要刻意留破绽还是分散按遭遇意图定。
- **可选截屏**（仅当用户要看图、或场景无墙体数据需肉眼看复杂地形时）：
  ```powershell
  fvtt-dm scene capture --out .fvtt-assistant\state\preview.png --pan-col 18 --pan-row 15 --scale 0.6
  ```
- 若需要精细底图网格标注（Full Design 且用户要求）：可用 `scripts\grid_preview.py`。

---

## 4. 可选 GM 日志（仅当用户要求时）

```powershell
fvtt-dm journal create --name "【GM】<遭遇名>｜<队伍>·<难度>" --file .fvtt-assistant\state\gm-note.md
# 更新或删除：
fvtt-dm journal update --id <journalId> --file .fvtt-assistant\state\gm-note.md
fvtt-dm journal delete --id <journalId>
```

- 默认 `ownership.default = 0`（仅 GM 可见），不会剧透给玩家。

---

## 5. 汇报模板（简洁优先）

- **快速布场汇报**：一句话结论（场景 + 双方阵容）+ 紧凑双方简表（Token 名 / 等级或 CR·XP / HP / AC / 格坐标）+ 2024 预算占比 + 1–2 条实战提醒（如残血/火球站位）+ 回读验收结果与回滚命令。
- 不需要主动附长篇 Markdown 文件或标注截图，除非用户追问或要求。

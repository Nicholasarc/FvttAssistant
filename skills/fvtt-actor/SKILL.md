---
name: fvtt-actor
description: FVTT Assistant 公用角色卡域（DM & PL 通用，按 mode 自动执行权限门禁）：通过 fvtt actor / fvtt translate 完成角色与物品查看编辑、做圆环头像、建卡传图与离线人物卡汉化。
---

# FVTT Assistant · 公用角色卡与离线汉化（DM & PL 共用）

> 统一入口：`fvtt actor <subcommand>` 与 `fvtt translate <subcommand>`（均支持 `--help` 查看详细参数）。
> 兼容别名：`fvtt-dm actors` 与 `fvtt-pl actor` 仍可用并自动与本命令组保持一致。

## 1. 权限门禁（按 `.fvtt-assistant.json` 的 `mode` 自动生效）

| 能力 | DM 模式（`mode=gm` + GM 账号） | PL 模式（`mode=pl` + 非 GM 账号） |
|---|---|---|
| `fvtt actor list / show` | 全世界角色目录、异常标记、精简战力卡 | 仅限自己 `isOwner === true` 的角色卡 |
| `fvtt actor set` | 修改角色/物品字段（默认预演，加 `--apply` 写入并回读） | 允许维护**自己拥有（`isOwner`）**角色卡的数值/法术准备/叙事字段（默认预演 DIFF，确认后 `--apply` 写入回读落回执；硬拒 `ownership`/`permission`/`_id`/`folder`/`_stats` 等权限与系统路径） |
| `fvtt actor item` | 完整内嵌物品 CRUD（`packs / list / show / backup / copy / create / update / delete`） | 允许在**自己拥有（`isOwner`）**角色卡上完整管理法术/特性/装备并从玩家可见 `Item` 合集导入（删前自动备份、落回执；硬拒非拥有卡与隐藏/非 Item 合集） |
| `fvtt actor make-token` | 离线裁切 512×512 圆环头像 PNG（依赖 Python Pillow） | 完全可用（纯本地） |
| `fvtt translate` | 离线 `fvtt-Actor-*.json` 汉化与校验 | 完全可用（纯本地） |
| `fvtt actor create / set-token` | 原生 CDP 建卡与上传绑定头像 | 硬拒 `PL_MODE_BLOCKED`（GM 专属） |

## 2. 高频操作与硬红线

### A. 编辑角色与内嵌 Item（`fvtt actor set` / `fvtt actor item`）
- 改/删前先 `fvtt actor item backup` 留 `toObject()` 备份；`item delete` 会自动落盘回滚备份。
- 带活动（`activities`）的自定义能力优先用 `fvtt actor item copy --pack <packId> --entry-name <name>` 或 `--from-item` 克隆样本后再改字段，不要手写整个 activity 结构。
- 所有写操作默认预演（或 `--dry-run`），展示摘要取得当次确认后再 `--apply`，并核对回读结果。

### B. 制作圆形 Token 头像（`fvtt actor make-token`）
- **面部居中硬要求**：必须先查看原图，再显式传 `--face "x,y,w,h"`（发顶→下巴头部框）或无脸主体传 `--subject "x,y,w,h"`（或 `--crop` / `--focus --zoom`）；只有确认原图已是面部居中的方图时才用 `--center`。禁止无参盲裁全身图。
- 检查输出 JSON 的 `faceCheck` 与 `warnings`（确保 `clearOfRing: true`）后再上传。

### C. 新建 Actor 与绑定头像（DM 专属：`fvtt actor create` / `set-token`）
- **模板类型默认 `npc`**（怪物/NPC/普通角色）；仅当用户明确要求玩家角色/冒险者/PC 时才传 `--actor-type character`。
- `fvtt actor create` 默认只生成带唯一 `requestId` 的请求 JSON 并打印摘要，不写世界；用户确认后带同一 `--request-id` 加 `--apply` 通过原生 CDP 创建（自带幂等防重）。
- 给已有 Actor 换头像：`fvtt actor set-token --actor <id|name> --token-path <token.png> [--portrait-path <portrait.png>] [--dry-run]`。

### D. 离线人物卡汉化（`fvtt translate`，等价于 `fvtt actor translate`）
- **三条底线**：(1) 只改 `name` 与 `description`，不动任何数值/flags/advancement；(2) **职业/子职业/种族/背景（`class/subclass/race/background`）保持英文原名**，否则 Plutonium 升级匹配会失效；(3) 原卡绝不覆盖，产物输出为 `.CN.json`。
- **标准四步**：
  1. `fvtt translate extract <原卡.json>` → 生成 `.todo.json`（自动跳过已有中文条目）
  2. 按需查词与正文片段：`fvtt translate lookup --spell|--type <t> --brief ...`、`fvtt translate passage "<term>"`、核对 `fvtt translate glossary`（2024 PHB 标准术语）
  3. `fvtt translate apply <原卡.json> <todo.json> -o <译卡.CN.json>`
  4. `fvtt translate compare <原卡.json> <译卡.CN.json>` → 必须 **0 违规**

## 3. 按需阅读的参考文档（`references/`）

- dnd5e 5.x 数据模型与常见字段陷阱：`references/dnd5e-data-model.md`
- Actor 内嵌 Item 与 activity 进阶操作笔记：`references/actor-item-crud.md`
- midi-qol activity 参数与 `onUseMacroName` 写法：`references/midi-qol-activity-parameters.md`
- 2024 PHB 权威翻译术语表：`references/glossary.json`

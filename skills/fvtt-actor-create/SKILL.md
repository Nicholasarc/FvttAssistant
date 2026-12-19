---
name: fvtt-actor-create
description: 在 Foundry VTT（dnd5e）里创建 Actor 并处理头像：用 arcanedesk-cli actor-create 新建空白/合集复制的 Actor、导入 Actor 导出件。模板类型**默认 NPC（actorType=npc：怪物/NPC/普通角色）**，只有用户明确表示要玩家角色、冒险者、为自己车卡这类需求时才建玩家模板（character）。对新 Actor 或已有 Actor 的“没头像”情况，先问用户要不要做 token 头像，拿到一张原图后先看原图、把人物面部居中裁成 512×512（头肩像，头部占画布约 40%，禁止全身中心裁切）；找不到脸/无脸主体时改框主体锚点并优先问用户，判断不了就跳过不硬猜。再用圆环 PNG 蒙版做成圆形 token 并上传设好 img / prototypeToken。当用户要“创建角色/NPC/Actor”“给角色做 token 头像”“给没头像的 Actor 补头像”“裁切头像做圆形 token”时使用。
---

# FVTT Actor 创建 + Token 头像（dnd5e）

适用：在 Foundry VTT（dnd5e 5.x）世界里**新建 Actor**，或**给没有头像的 Actor 补做一张 512×512 的圆形 token 头像**。
不负责：升级/职业 advancement、完整角色卡数值构建、导入 compendium 内容（用 `fvtt-plutonium-import` / `fvtt-encounter-design`）。

基线：Foundry 13.351 / dnd5e 5.3.3 / arcanedesk-cli **0.3.1**（`actor-create` / `actor-update` / `asset-upload` / `actor-get` 是 0.3.1 的 Foundry 直连命令，见 CLI 包内 `dist/cli.js`）。先读 `fvtt-arcanedesk-local`；没接入先走 `fvtt-onboarding`。

## 0. 创建前先定两件事：模板类型、头像

### 0.1 模板类型：**默认 NPC**；只有用户明确要玩家角色才用 character

dnd5e 的 Actor 有 `npc`（NPC/怪物模板）和 `character`（玩家角色模板）两种，字段结构不同。**默认一律用 NPC 模板**，不要凭名字或感觉升级成 PC。

| 用户说的话（示例） | 模板 `actorType` |
|---|---|
| 没说“玩家角色”的任何情况：怪物、敌人、NPC、商人、村民、守卫、头目、宠物、召唤物；“帮我建个叫 XX 的角色/Actor”；“随便建个角色试试” | **`npc`**（默认） |
| **明确**表达要玩家角色：玩家角色、PC、冒险者、英雄、我的角色（自用 PC）、给自己/队友车卡、要 character/玩家模板 | **`character`** |

- 只有**明确**表示“玩家角色 / 冒险者 / 为自己车卡”这类需求才用 `character`；含糊、默认、拿不准 → 一律 `npc`。
- 拿不准却仍然照做了：按 `npc` 创建，交付时说明“这是按 NPC 模板建的；如果它是玩家角色，告诉我重新建”。**不要**反过来默认 character 再解释。
- 禁止为了“保险”先建 character；禁止把怪物/NPC 建成 character。
- 工具：`fvtt-build-actor-create.ps1` 的 `-ActorType` 默认 `npc`，只有明确要 PC 才显式传 `-ActorType character`。创建后必须用 `actor-get` 回读 `type`（`npc`/`character`）确认与预期一致；不一致就报告用户，别继续往上堆东西。
- 从合集条目复制（`-PackId/-EntryId`）时，`npc/character` 由源 Actor 决定，不套用本默认；用户若本意是建玩家角色而源是 NPC，要改走空白 character 模板（另行确认）。

### 0.2 速览：创建 Actor 前先决定头像

```
要建 Actor ──► 会从 Plutonium 导入吗？（或来源自带 img）
   │ 是 → 保持自带头像，不问 token
   │ 否（空白 actor-create / 非 Plutonium / 没头像）
   ▼
问用户：“要不要给它做一张 token 头像？需要你提供一张原图。”
   │ 不 ─► 跳过，Actor 用系统默认占位图
   │ 要 ─► 用户给原图（本地路径/附件）
   ▼
fvtt-make-token.py：先看图 → --face 头部框取景（脸居中、头高≈40%）→ 512×512 → 圆形蒙版 + 圆环边框 → <name>-token.png（另出 -portrait.png）
   ▼
创建时：fvtt-build-actor-create.ps1 把 token 打包进 actor-create 的 image.upload → 一次调用 actor-create
创建后/已有 Actor：fvtt-actor-set-token.ps1 → asset-upload + actor-update
   ▼
actor-get 回读 img / prototypeToken.img 确认
```

## 1. 什么时候算“没有头像”

- 来源是**空白** `actor-create`（`source:{kind:"blank"}`）且没给 `image`。
- 来源不是 Plutonium 导入，Actor 的 `img` 为空或是 dnd5e 默认占位 SVG：
  `systems/dnd5e/icons/svg/actors/npc.svg`、`.../character.svg`、`icons/svg/mystery-man.svg` 等。
- Plutonium 导入的怪物/角色通常自带 `img`（`https://cdn.5e.tools/...`）和 `prototypeToken.texture.src`（`assets/srd5e/...`），**不要主动问**；用 `actor-get <id> --summary` 看 `img` / `prototypeToken.img`。
- 从合集条目复制（compendium）的 Actor 多半自带头像；看 `img` 实际值再判断。

判断永远以实际读回的 `img` / `prototypeToken.img` 为准，不要猜。

## 2. 问用户（必须问，别擅自决定）

用户同意做 token 时用类似的话术：

> 这个 Actor 不是 Plutonium 导入的，目前没有头像。要不要我给它做一张圆形的 token 头像？需要你提供一张图（立绘/插画/照片，本地路径或直接发我）。我会把主体裁成 512×512，再套上圆框；不做也可以，就先用默认头像。

- 用户同意 → 要**一张图**；用户拒绝或没给 → 跳过，不联网找图、不自造图。
- Agent 自己先看这张图（`read_image`），**量出头部框（发顶→下巴，含头发宽）**；取景以“脸”为中心，不是以整张立绘/身体为中心。圆环盖住的是四角外圈（512 图里圆环内沿半径约 219px），脸和头发必须完整落在内沿以内并留余量。具体标准见 §3。

## 3. 做 token 图（本地，不碰 Foundry）——**面部居中是硬要求**

> **token 的主角是脸，不是全身像。** 以下四条缺一不可：
> 1. **先看原图**（`read_image`）再取景，必须显式指定取景（`--face` / `--crop` / `--focus` / `--center`）；**不传取景参数脚本直接报 `FRAMING_REQUIRED`**，不再默认中心裁切。
> 2. **脸的中心对准 512 画布的正中心**（`centerOffsetPx` 约 `[0,0]`，偏差 ≤ 5% ≈ 25px）。
> 3. **头部（发顶→下巴，含头发）约占 512 画布的 35%–45%**（`--face` 默认 `--face-ratio 0.40` → 约 205px；可见圆直径约 438px，头约占可见圆 41%–52%）。要的是清楚的头肩/胸像，**绝不是全身缩略图**。
> 4. **头、脸、头发完整落在圆环内沿以内并留余量**（`faceCheck.clearOfRing=true`，`clearanceToRingPx ≥ 10` 更好）；圆环绝不能压到脸/发顶。
>
> **错误示范（上一版样例，已作废）**：832×1216 的全身立绘直接中心方形裁切 `[0,192,832,832]` → 脸只占一小块、顶在画面上沿且被圆环压住，比例完全不对。上一版输出图不要再用/再引用；重跑一律按本节。

### 取景参数（必须显式给一种）

| 参数 | 说明 |
|---|---|
| `--face "x,y,w,h"`（推荐） | 原图像素坐标的**头部框**（发顶→下巴；左右含头发/耳朵）。脚本把框中心放到画布正中心，框高按 `--face-ratio` 占画布比例（默认 0.40）；框若比这更宽则自动放大裁切区以保住整个头部。 |
| `--crop "x,y,w,h"` | 原图方形像素框（w==h）；自己保证脸在框中心、比例合适。 |
| `--subject "x,y,w,h"` | **找不到脸/没有脸时的降级**：主体锚点框（语义同 `--face`，二者只能给一个）。见下面「找不到脸怎么办」。 |
| `--focus fx,fy [--zoom z]` | 归一化取景中心 + 放大倍数（z>1 更紧）。 |
| `--center` | 只在你确认原图已是“脸部居中、比例合适的方图/头像”时使用。 |

怎么量 `--face`：看原图（可画粗网格）估出头部框——`x,y` 是头部框左上角，`w` 是左右宽度（含头发），`h` 是发顶到下巴；不确定就输出后看图微调。

### 找不到脸怎么办（脚本不做人脸检测，判断就是你看图）

脚本本身**没有人脸检测**；所谓“检测”就是你看原图判断。看不清/找不到脸时**不要硬编一个 `--face`，也不要用全身中心默认**，按顺序降级：

1. **图里本来就没脸**（软泥怪、史莱姆、载具、元素、机械、符号/徽记、背影剪影）或**脸被完全遮挡/太小太糊**，但画面有明确的单个主体：
   - 改传 `--subject "x,y,w,h"`——**主体锚点框**（人形可框头+肩，非人形框主体轮廓/核心），语义与 `--face` 完全一样：框中心=画布中心，框高默认占画布 40%（`--face-ratio` 可调）。输出 `cropMode="subject"`；`faceCheck` 字段照常给居中偏差/占比/离环余量（即锚点检查）。
   - 验收标准不变：主体居中、完整落在圆环内沿以内留 ≥10px 余量、不是缩略图；仍须 `read_image` 复核。
2. **多张脸/多个主体、分不清该用哪个**，或**分辨率太低、裁出来必糊**：**问用户**——“这张图我识别不到清晰的面部/不确定该以哪个为主体：A) 告诉我框哪个区域/换一张更清晰的头像；B) 直接按主体中心裁；C) 先不做头像。” 用户给了框/新图就按 §3 重做。
3. **用户不选/做不了**：**跳过 token 头像**，Actor 保持系统默认占位（或等用户补图）；不要上传一张猜的图。
4. **模糊/低清的提醒**：源图头部区域小于约 200×200 px 或明显模糊时，明确告诉用户“裁到 512 会糊”，建议换高清图；用户坚持再做，并 `read_image` 复核。

> `--center` 只适用于“已经确认脸部/主体居中且比例合适的方图”，**不能**拿来给全身立绘兜底。

```powershell
# 例：832×1216 的全身立绘，头部框 x≈312..520、y≈182..342
python <s>\scripts\fvtt-make-token.py --source "D:\path\立绘.png" --name "半龙蓝鳞" --face "312,182,208,160"
# 想头再大一点：--face-ratio 0.44；或改用方形框 / 焦点
python <s>\scripts\fvtt-make-token.py --source ... --name ... --crop 216,62,400,400
python <s>\scripts\fvtt-make-token.py --source ... --name ... --focus 0.5,0.2155 --zoom 2.08
# 已确认是脸居中的方图头像，才用 --center
python <s>\scripts\fvtt-make-token.py --source ... --name ... --center
# 只要 512 方形人像、不套圆环
python <s>\scripts\fvtt-make-token.py --source ... --name ... --face "..." --no-token
```

- 需要 **Python 3 + Pillow**（`pip install pillow`）。脚本：`scripts\fvtt-make-token.py`（下用 `<s>` 指本技能目录）。
- 默认输出到当前目录 `.fvtt-assistant\tokens\`：`<name>-portrait.png`（512×512 方形，可作 Actor 头像 `img`）和 `<name>-token.png`（512×512 圆形 token：人像按圆环内沿裁圆 + 叠上圆环边框）。
- 默认边框：技能自带 `assets\fifthed_border_medium.png`（256 原图放大到 512；中心透明圆环）。换边框：`--border <自己的圆环.png>`（要求方形 PNG、中心透明；不要它时加 `--no-token`）。
- **输出 JSON 的 `faceCheck` 必须看**：`centerOffsetPx` 接近 `[0,0]`；`heightFractionOfCanvas` 在 0.35–0.45；`clearOfRing` 为 true 且 `clearanceToRingPx` ≥ 10；`warnings` 为空。不达标就调 `--face` 框/`--face-ratio` 或换 `--crop` 重跑（同名覆盖）。用 `--crop/--focus/--center` 时没有 `faceCheck`，人工复核步骤更不能省。
- **生成后必须再看一遍 `<name>-token.png`**（`read_image`）做人工复核：脸在正中间、完整露出、头顶/下巴有余量、是头肩 token 不是全身缩略图。`faceCheck` 只是辅助；图不合格就重来——**没有复核过的图不准交付/上传**。
- 边框来源/授权：见 `assets\README.md`（用户提供；PNG 只有 Affinity Photo 元数据、无许可信息，**对外分发前请确认授权**；不确定就换边框或删掉自带 PNG）。

## 4. 创建 Actor（写操作：先展示摘要，取得当次确认）

### 4.1 生成 actor-create 入参（只写本地 JSON，不写世界）

```powershell
# 默认：空白 NPC 模板（怪物/NPC 都用它；-ActorType 不写也是 npc），带 token 图上传
pwsh -File <s>\scripts\fvtt-build-actor-create.ps1 -Name "半龙（蓝鳞）" -ActorType npc -TokenPath ".fvtt-assistant\tokens\半龙（蓝鳞）-token.png"
# 不带头像
pwsh -File <s>\scripts\fvtt-build-actor-create.ps1 -Name "某某" -ActorType npc
# 只有用户明确说“玩家角色 / 冒险者 / 给自己车卡”时，才用 character 模板
pwsh -File <s>\scripts\fvtt-build-actor-create.ps1 -Name "凯兰" -ActorType character -TokenPath ".fvtt-assistant\tokens\凯兰-token.png"
# 从合集条目复制（packId/entryId 同时给；类型由源 Actor 决定）
pwsh -File <s>\scripts\fvtt-build-actor-create.ps1 -Name "哥布林头目" -PackId "dnd5e.monsters" -EntryId "goblin"
```

脚本读取 `.fvtt-assistant.json`：`origin` 取 `origin` 或 `targetUrl` 的 `scheme://host:port`；`world.id` 用只读 `world-info` 读（也可 `-WorldId/-Origin` 显式给）；`requestId` 自动生成；`TokenPath` 给了就嵌入 `image.upload`（`dataPath` = `arcanedesk/assets/<sha256>.png`，含 base64、hash、mimeType、extension）；默认写到 `<stateDir>\actor-create-<slug>.json`。
`-OutFile` 已存在时会拒绝（避免误复用旧 requestId）——重试用同一份 JSON；确实要新请求再 `-Force`/换名。

执行前给用户看摘要：**名字、npc/character、来源（空白/合集 pack+entry）、world、是否带头像（sha256）**，得到当次确认后再执行。

### 4.2 执行

```powershell
arcanedesk-cli --port 9333 --profile foundry --target-url "<targetUrl>" actor-create --json "@<payload.json>"
```

- 结果为 `data.status`：`completed` 才算成功。记录 `data.verification[0].actorUuid`（以及 `steps` 里的 `actor-image`、`grant-items` 状态）。
- `rejected`：看 `data.code`/`message`（例如 `NAME_COLLISION` 带 `candidates`）；没有写入。
- `partial` / `indeterminate`：**不要重放**。先 `arcanedesk-cli ... actor-search --query <名字>` / `actor-get` 回读；Actor 若已建好（`flags.arcanedesk.requestId` 对应），改用 §5 `fvtt-actor-set-token.ps1` 补图或按 `steps` 补完；确认没建再决定是否复用同一个 requestId 重试。

### 4.3 之后回读

```powershell
arcanedesk-cli --port 9333 --profile foundry --target-url "<targetUrl>" actor-get "<actorId 或名字>" --summary
```

看 `id`、`uuid`、`type`、`img`、`prototypeToken.img`（= `prototypeToken.texture.src`）。**`type` 必须是预期的模板**（默认 `npc`；只有用户明确要玩家角色才允许是 `character`）。带 token 创建成功后，这两个图应为 `arcanedesk/assets/<sha256>.png`。

### `actor-create` 参数速查（CLI 0.3.1 源码实测口径）

| 字段 | 说明 |
|---|---|
| `world:{id,origin}` | 必填。`id` 必须等于当前世界 id；`origin` 是 `scheme://host:port`（与页面同源） |
| `requestId` | 必填、唯一；写进 Actor 的 `flags.arcanedesk.requestId`，用于核对/恢复；长度/字符 `[A-Za-z0-9._-]{8,128}` 更稳 |
| `name` | 必填，非空、≤256 字符；世界内**重名会被拒**（NAME_COLLISION） |
| `source` | 必填。`{kind:"blank", actorType:"npc"\|"character"}`（**默认 `npc`；只有明确要玩家角色才 `character`**）或 `{kind:"compendium", packId, entryId}`（源必须是 Actor） |
| `prototypeToken:{name}` | 可选；给了就必须有非空 `name` |
| `folderId` | 可选；Actor 文件夹 id |
| `dnd5e:{abilities:{str:...}}` | 可选；基础属性值（种族/ASI advancement 会叠加在基础值上） |
| `initialItems` | 可选；compendium 物品授权列表（本次未验证，先不碰或通过 `actor-add-items` 另做） |
| `image` | 可选。`{dataPath, upload:{base64, hash, mimeType, extension}}`；`dataPath` 必须等于 `arcanedesk/assets/<sha256>.<ext>`；仅 png/jpg/webp；文件 ≤10 MiB；上传后 CLI 会设 `img`、`prototypeToken.texture.src`（若 ring 启用也设 `prototypeToken.ring.subject.texture`）并回读确认 |

其他等价入口：`actor-create-from-compendium --json ...`、`actor-import --file <导出.json>`（完整 Actor 导出导入；本轮未实测）。创建后加物品/改字段用 `actor-add-items` / `actor-update` 等（见 `--help` 与 CLI 源码；未实测的命令先小范围试）。

## 5. 给已有 Actor（或创建时没设图）补 token：上传 + 写回

```powershell
pwsh -File <s>\scripts\fvtt-actor-set-token.ps1 -Actor "<actorId|uuid|名称>" -TokenPath ".fvtt-assistant\tokens\X-token.png" -PortraitPath ".fvtt-assistant\tokens\X-portrait.png" -DryRun   # 先看计划
pwsh -File <s>\scripts\fvtt-actor-set-token.ps1 -Actor "<actorId|uuid|名称>" -TokenPath "...\X-token.png" -PortraitPath "...\X-portrait.png"
```

- 脚本做的事：`asset-upload` 把 PNG 传到 `arcanedesk/assets/<sha256>.png`（内容寻址；`overwrite:true` 对同内容幂等）→ `actor-update` 写 `img`（PortraitPath 给了就用方形人像，否则同 token）、`prototypeToken.texture.src`、`prototypeToken.ring.subject.texture` → 检查返回的 `actor.img` / `actor.prototypeToken.img` 是否等于目标路径。
- 同样是写操作：先给用户看“改哪个 Actor、用哪张图”，得到当次确认再跑（不传 `-DryRun`）。
- 只改 Actor 的**原型 Token**（以后放下的 token 默认用它）。场景里**已经放下的 token** 有自己的 `texture.src`，不在本脚本范围；需要时单独处理（`actor-edit` 的 `syncPlacedTokens` 或直接更新已放置 token，未实测）。

## 6. 实测情况（2026-12-19）

- `fvtt-make-token.py`（2026-12-19 修订：面部居中）：用 832×1216 的立绘 `Portrait_Criella.png` 复测——`--face "312,182,208,160"` → crop `[216,62,400,400]`、zoom 2.08：`faceCheck.centerOffsetPx=[0,0]`、`heightFractionOfCanvas=0.40`、`farthestCornerPx=167.9`、`clearanceToRingPx=51.1`、`clearOfRing=true`、`warnings=[]`；且 `read_image` 目视确认脸居中、头肩完整、圆环未压脸。不给任何取景参数 → `FRAMING_REQUIRED`（退出 1）。上一版样例 `[0,192,832,832]`（全身中心方形 → 脸偏上/头太小/被圆环压）已作废，仅作为错误示范。
  另：输出 512×512 RGBA；四角 alpha=0、中心不透明；圆环内沿半径 219 px（自动测量）；`--focus/--zoom`、`--crop`、`--center`、`--no-token`、非方形 crop/缺文件报错都验证过。
- `fvtt-build-actor-create.ps1`：生成 payload 的 `world.id`/`origin` 经真实只读 `world-info` 读到；`image.upload` 的 base64 还原后与原 PNG 字节一致、sha256 一致、dataPath 规则一致。
- `actor-create`（真实 CLI，0.3.1）：用本脚本生成的 payload 构造**重名**场景 → 返回 `data.status="rejected", code="NAME_COLLISION"`，世界不变（前后 `actor-search` 一致）——只验证了拒绝路径与参数格式，**没有真实创建一个 Actor**。
- `fvtt-actor-set-token.ps1`：`-DryRun` 验证过；`actor-update` 对一个不存在的 Actor id 试探结果是 `FOUNDRY_SDK_RUNTIME_INTERRUPTED`（CLI 把页面异常包成 indeterminate，**不代表已写入**；不要重放）；`asset-upload` 的缺文件报错验证过。**成功上传 + 成功改图的真实写入路径尚未在真实世界验证**——正式用之前先找用户确认，在一个测试 Actor 上跑通一遍再推广。
- 未验证：`actor-create` 带 image 上传的完整成功路径、`initialItems`、`actor-import`。

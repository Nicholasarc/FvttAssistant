# FVTT Assistant Skills

一套面向 Foundry VTT（dnd5e）的 agent 技能集合：新用户接入、连接、代操战斗、副 DM 账本与工具、遭遇设计、角色卡维护/翻译、数据模型与本地化排障，以及面向**玩家**的 **PL 模式**（改自己的卡、监听自己的回合、战术推荐、确认后一键执行）。
全部基于 **Foundry 13.x + dnd5e 5.x + midi-qol 13.x** 实测整理（基线：Foundry 13.351 / dnd5e 5.3.3 / midi-qol 13.0.63 / arcanedesk-cli 0.3.1，2026-12-19）；PL 模式为 v0.4.0 新增、v0.4.1 调整（权限交给 Foundry、任意字段；每次启动先问身份），离线自测通过、待真实玩家账号实测（见下文）。

> **每次会话启动先问身份**：agent 会先问「这次您是 DM（默认）还是 PL（玩家）？」，未回答按 DM。答 PL 用 `skills\fvtt-onboarding\scripts\fvtt-mode.ps1 -Mode pl` 记录（DM 用 `-Mode dm`）；每次启动重新问。
> **维护 / 二次开发先看 [MAINTAINING.md](MAINTAINING.md)**：源 = 仓库 `skills\`；运行时安装副本（本机 `D:\DND\5E\.agents\skills\fvtt-*`）**只在发布新版本时由 `release.ps1` 自动更新**，skill 使用期间不复制；`build.ps1` 校验/打包；测试入口与已知缺口都在里面。
>
> **新用户先看 [ONBOARDING.md](ONBOARDING.md)**：需要你准备什么（FVTT 网址、一个给 agent 用的 GM 账号……）、怎么一键接入、体检怎么看。或直接在包目录跑 `pwsh -File onboard.ps1`（它也会先问身份）。
> **你是玩家？** 看 **[PL-MODE.md](PL-MODE.md)**：与玩家同一账号、同一浏览器会话，不另开浏览器窗口；权限由 Foundry 账号决定，默认只监听+推荐，不自动执行。
> 依赖安装（必需的 **ArcaneDesk CLI** + 上游技能，可选的 **5E 不全书搜索服务** / Python Pillow / Foundry 模块）：见 **[DEPENDENCIES.md](DEPENDENCIES.md)**。

> 本包**不包含**任何特定世界的地址、账号、token id、截图或对局记录。连接参数由使用者自己的 `.fvtt-assistant.json` 提供。

## 包含的技能（14 个）

| skill | 用途 |
|---|---|
| `fvtt-pl-mode` | **PL（玩家）模式**：玩家适度辅助——改角色卡（任意可写字段/物品字段，预演→确认→回读；权限交给 Foundry，不再设白名单/不拒绝 GM 账号）、只读监听自己的回合、推荐战术、玩家同意后一键执行（`execute-turn --no-gm`、`advance:false`）。每次启动先问身份（DM 默认 / PL），用 `fvtt-mode.ps1` 记录；`mode` 只是身份标记，不再按它封禁 GM/副 DM 脚本 |
| `fvtt-onboarding` | **新用户入口**：要接入信息 → 装技能/写配置 → 起专用调试 Chrome → 只读体检 → 路由到具体 skill；带 `fvtt-onboard.ps1` / `fvtt-check.ps1` / `fvtt-launch-chrome.ps1` |
| `fvtt-arcanedesk-local` | **连接约定**：arcanedesk-cli 连接约定、独立调试 Chrome、配置、doctor/wait-ready、bring-front、debug-eval 门禁 |
| `fvtt-combat-dm` | 战斗流程总纲（读战况 → 思考 → runner 执行 → watcher 唤醒）+ 怪物/NPC 代操 + 全部战斗脚本 |
| `fvtt-combat-pc` | 代操玩家角色卡（character）的额外规范（资源/准备法术/升环/专注/自指 rider） |
| `fvtt-deputy-dm` | **副 DM 总纲**：战斗账本、轮外 reaction/legendary/mythic、模板 AoE、状态修正、0HP/死亡豁免、移动、手动模板库 |
| `fvtt-active-effects` | ActiveEffect / DAE / midi-qol flags / ActiveAuras 工具箱：优劣势、豁免、光环模板与验收 |
| `fvtt-encounter-design` | dnd5e 2024 遭遇设计与布怪：XP 预算 → 选怪 → Plutonium 导入 → 站位 → GM 日志 → 回读验收 |
| `fvtt-plutonium-import` | 用 Plutonium 公开 API 程序化导入 5e.tools 内容 + 回读校验 |
| `fvtt-actor-create` | **新建 Actor + Token 头像**：`actor-create` 空白/合集复制（**空白默认 NPC 模板 `actorType=npc`；只有用户明确要玩家角色/冒险者/为自己车卡才用 `character`**）；没头像时先问用户，拿原图后**面部居中**裁 512×512（头高≈40%；无脸主体用 `--subject` 锚点框，判断不了先问用户/跳过）再用圆环 PNG 蒙版做圆形 token（`fvtt-make-token.py` / `fvtt-build-actor-create.ps1` / `fvtt-actor-set-token.ps1`） |
| `fvtt-actor-item-crud` | Actor 内嵌 Item 的 CRUD 与 dnd5e/midi-qol activity 参数速查 |
| `fvtt-dnd5e-data-model` | dnd5e 5.x 数据模型读写陷阱（SetField / ActivityCollection / 克隆 activity / 坐标偏移） |
| `fvtt-dnd5e-locale` | dnd5e 世界中文化诊断（i18n vs Babele） |
| `fvtt-actor-translate` | 人物卡 JSON 汉化（不动结构/职业名英文/原卡不覆盖）；可选依赖 5E 不全书语料 |

另外需要**上游**技能（随 arcanedesk-cli 分发，本包不复制）：`arcanedesk-cli`、`arcane-cli-shared`、`arcane-cli-troubleshooting`（以及只在奥法地图 mtcompat 页面用的 `arcane-cli-mtcompat-*`）。缺它们不影响脚本运行，但建议按上游文档安装。

## 环境要求

- Windows 10/11 + PowerShell 7（`pwsh`）；Node.js **24.x**（上游 `arcanedesk-cli` 的安装要求）；Chrome。
- `arcanedesk-cli`（`npm i -g @arcanedesk-cli/cli@latest`，期望 `>= 0.3.0`）。装好后用它拉取/更新上游技能（`arcanedesk-cli skill pull --out <某个目录>`；单入口 `arcanedesk-cli` 用 `npx skills add tanis90/arcanedesk --skill arcanedesk-cli ...` 安装，详见 `arcanedesk-cli/setup.md`）。**完整安装/升级步骤见 [DEPENDENCIES.md](DEPENDENCIES.md) A 节。**
- 一个可登录的 Foundry VTT 世界（dnd5e 系统），以及一个给 agent 用的 **GM 账号**（推荐专用账号）。
- 战斗/副 DM 类技能假设装了 **midi-qol**（13.x），可选 DAE、times-up、ActiveAuras / auraeffects、dfreds-convenient-effects。
- 遭遇设计用到 **Plutonium** 模块；Plutonium 导入/遭遇设计里的中文名查询用到 dnd5e 2024 规则。
- 可选：**5E 不全书**搜索服务（`https://github.com/DND5eChm/5echmweb_search`，`npm install` + `npm start`，默认 `http://127.0.0.1:13000`）——供 `fvtt-rules-lookup.ps1` 与 `fvtt-actor-translate` 使用；没有也不影响其它技能。**安装、配置、验证步骤见 [DEPENDENCIES.md](DEPENDENCIES.md)**。
- 可选：Python + Pillow（`fvtt-encounter-design/scripts/grid_preview.py`）。

## 安装

### 一键引导（推荐，新用户）

```powershell
pwsh -File .\onboard.ps1
```

它会检查环境 → 把 `skills\fvtt-*` 装到 `<工作区>\.agents\skills\`（被改过的同名 skill 先备份到 `<工作区>\.fvtt-assistant\backup\skills-<时间戳>\`）→ 问网址并写 `.fvtt-assistant.json` → 起专用调试 Chrome → 等你自己登录 → 跑只读体检。
常用参数：`-TargetUrl <url>`、`-Workspace <目录>`、`-CdpPort 9333`、`-ChromePath <chrome.exe>`、`-NoWait`、`-NoLaunch`、`-SkipInstall`、`-Force`。详见 [ONBOARDING.md](ONBOARDING.md)。

### 手动安装

1. 把 `skills\` 下的 `fvtt-*` 目录复制到你的 agent 的 skills 目录：
   - DSH / 本机约定：`<你的工作区>\.agents\skills\`（或用户级 `%USERPROFILE%\.agents\skills\`）。
   - 也可以用自带脚本：`pwsh -File install.ps1 -SkillsDir D:\your-workspace\.agents\skills`
   - 其它 agent 平台按其 skill 目录约定放置（每个目录一个 `SKILL.md`）。
2. 在**你的项目根目录**放一份 `.fvtt-assistant.json`（从 `config.example.json` 复制后改）：
   ```json
   {
     "targetUrl": "http://<host>:<port>/game",
     "cdpPort": 9333,
     "profile": "foundry",
     "stateDir": ".fvtt-assistant/state",
     "ledgerDir": ".fvtt-assistant/battles"
   }
   ```
   环境变量也可覆盖：`FVTT_TARGET_URL`、`FVTT_CDP_PORT`、`FVTT_PROFILE`、`FVTT_ASSISTANT_CONFIG`。
   所有脚本通过 `fvtt-deputy-dm/scripts/deputy-common.ps1` 读同一份配置。没有配置会直接报错，不会猜地址。
3. 起**独立的**调试 Chrome（专用 profile + `--remote-debugging-port=<cdpPort>`），自己登录 Foundry。**不要复用/关闭日常浏览器**。可用 `pwsh -File <skills>\fvtt-onboarding\scripts\fvtt-launch-chrome.ps1 -ConfigPath <配置>`，或手动命令见 `fvtt-arcanedesk-local/SKILL.md`。
4. 验证（只读）：`pwsh -File <skills>\fvtt-onboarding\scripts\fvtt-check.ps1 -ConfigPath <配置>`；
   或手动：`arcanedesk-cli --port <cdpPort> --profile foundry --target-url <targetUrl> doctor` —— 注意 `doctor` 退出码 1 可能只是缺 midi-qol，要看返回的 `diagnostics` 分项。

## 技能之间怎么串

- 新用户：`fvtt-onboarding` → `fvtt-arcanedesk-local` →（备团）`fvtt-encounter-design` →（战斗）`fvtt-combat-dm` / `fvtt-combat-pc` + `fvtt-deputy-dm`（+ `fvtt-active-effects`）。
- 玩家：`PL-MODE.md` → `fvtt-pl-mode`（`fvtt-pl-status` → `fvtt-pl-actor` / `fvtt-pl-watch` → `fvtt-pl-recommend` → 玩家同意 → `fvtt-pl-execute -Confirm`）。默认走这条；GM/副 DM 脚本不再按 `mode` 硬拒，能不能跑由 Foundry 权限与 CLI 门禁决定。
- 修改 Actor/Item 前读 `fvtt-actor-item-crud` + `fvtt-dnd5e-data-model` + `fvtt-plutonium-import`（导入时）。
- 中文化诊断用 `fvtt-dnd5e-locale`；人物卡汉化用 `fvtt-actor-translate`。
- 连接参数只在 `.fvtt-assistant.json` 里改，脚本不再硬编码地址/端口/路径。
- 数据落盘：账本写在 Combat flag（`world.deputyLedger`）并镜像到 `ledgerDir\<battleId>\ledger.json`；状态/收据在 `stateDir`。

## 工作原则（重要）

- **优先走引擎**：midi-qol 工作流 / activity 接口（`use-action`、`execute-turn` 实际调 `MidiQOL.completeItemUse`）、DAE/ActiveEffect flags、aura、模板；不要绕过它们自己算。手动脚本只是引擎不支持/拿不到时的兜底。
- 规则查权威数据：activity/item 数据、compendium、5E 不全书（若部署），不要凭记忆造规则/译名。
- 写世界前向用户展示摘要并取得**当次**确认；`--yes` 参数不是确认。
- **PL（玩家）身份**：每次会话启动先问身份（DM 默认 / PL）；PL 用用户本人已登录的浏览器会话（不另开窗口、不切账号），权限交给 Foundry（`isOwner` 等，不再设字段白名单或拒收 GM 账号）；默认不自动执行、执行不自动 `next-turn`；写入/执行未完成或不确定不重放。
- 不确定的写入（indeterminate / RUNTIME_INTERRUPTED）**禁止重放**，先回读对账。
- 角色/物品、场景、账本等一切以实际回读为准。

## 已知边界 / 未验证

- 版本敏感：字段/命令以基线版本为准；换版本先做只读探测（`fvtt-check.ps1` / `doctor`、`token-actions`、`turn-context`）。
- 引导脚本与 Chrome 启动按 Windows 编写和实测；其它平台未验证。
- 模板类 activity（`placed-template / wait-for-human`）：CLI `execute-turn/use-action` 直跑会停在 `WorkflowState_AwaitTemplate`；`fvtt-deputy-template.ps1` 已跑通模板自动结算路径（2026-12-19），`fvtt-deputy-aoe.ps1` 保留为手动兜底。
- `fvtt-deputy-dm` 的简化状态→攻击掷骰判定只是兜底；正路是 DAE/midi effect flags。AoE 手动脚本不计豁免优劣势。
- 移动脚本不做寻路/掩体/LOS；`-Force` 超速放行、`-Disengage` 实扣附赠未实测，首次先 `-DryRun`。
- 无真实巢穴动作怪物实测（仅 override 模拟账本逻辑）；专注自动断裂/受伤体质豁免靠 DM/回读。
- `fvtt-active-effects`、`fvtt-deputy-template.ps1` 为 2026-12-19 新增，已随 v0.2.0 进入本包。
- Plutonium/5E 不全书等第三方模块/数据源请按各自许可使用；本包不附带它们的代码/数据。
- **PL 模式（v0.4.0 新增 / v0.4.1 调整）目前只在离线假 CLI + 模拟页面对象上自测（34 项通过），未在真实世界账号实测**；依赖 CLI 0.3.1 的 `--no-gm`（`turn-context`/`battle-context`/`execute-turn`）与 `debug-eval` 不强制 GM。一键执行只覆盖 `execution=immediate` 的动作；模板/AoE、移动、反应需玩家手动。非 GM 对不属于自己的目标扣血可能被服务器拒绝或被 midi 留给 GM 结算；字段是否可写/回读一致由 Foundry 决定。详见 `PL-MODE.md`。

## 版本

v0.4.3 — 2026-12-19。新增发布脚本 `release.ps1`：发布新版本时一条命令完成「校验版本/README/tag → 36 项离线回归 → build 出 release zip → git commit/tag/push → install.ps1 更新运行环境 `D:\DND\5E\.agents\skills` → 校验哈希一致」。明确分工：**仓库 `skills\` 是唯一源；skill 使用期间只读已安装副本、不复制；只有发布时才更新 DND 目录下的 skill**。修复 `install.ps1`：已存在的同名 skill 目录整体替换（先删旧目录再复制），不再嵌套；`MAINTAINING.md` 补发布流程。
v0.4.2 — 2026-12-19。为接手维护补自述：新增包根 **[MAINTAINING.md](MAINTAINING.md)**（源/产物目录、构建、测试入口、关键设计、坑与未验证项）与可运行构建脚本 **[build.ps1](build.ps1)**（`-CheckOnly` 校验 skills 与源一致；默认同步 + 校验 manifest + 按 `manifest.version` 打包 zip）。无行为变更；PL 离线自测仍 36 项通过。
v0.4.1 — 2026-12-19。按用户反馈调整身份/权限设计：**每次会话启动先问身份（DM 默认 / PL 玩家）**，新增 `fvtt-onboarding\scripts\fvtt-mode.ps1 -Mode dm|pl` 写 `mode`；`onboard.ps1` 交互时也会先问身份。**权限交给 Foundry 账号**：移除 `deputy-common.ps1` 的 `mode=pl` 拦截、移除 PL 脚本的 `mode=pl` 强制与 `PL_REQUIRES_NON_GM`/`PL_WATCH_REFUSED` 拒绝；`fvtt-pl-actor.ps1` 取消字段白名单，任意字段/路径可尝试（`-Field`/`-Set`/`-PatchFile`，`-Item` 不限字段），仍保留默认预演、确认后 `-Apply`、回读与回执；`fvtt-check.ps1` 的 PL 分支对 GM 账号只 WARN 不 FAIL。保留用户明确要求：PL 不另开浏览器窗口（`fvtt-launch-chrome.ps1` 在 `mode=pl` 时仍拒绝）、默认不自动执行、执行不自动过回合。离线自测更新为 36 项通过。
v0.4.0 — 2026-12-19。新增 **PL（玩家）模式**：新 skill `fvtt-pl-mode`（`fvtt-pl-status.ps1`、`fvtt-pl-actor.ps1`、`fvtt-pl-watch.ps1`、`fvtt-pl-recommend.ps1`、`fvtt-pl-execute.ps1`、`fvtt-pl-common.ps1` + 页面端 JS）、包根 `PL-MODE.md`；`.fvtt-assistant.json` 新增 `"mode": "gm"|"pl"`（缺省 gm；`FVTT_MODE` 可临时覆盖）——`mode=pl` 时所有 GM/副 DM 脚本（`deputy-common.ps1`）直接拒绝；`fvtt-check.ps1` / `fvtt-onboard.ps1` 支持 `-Mode pl`（只读 `--no-gm` 探测，**不启动浏览器**；体检看账号是否非 GM、dnd5e、是否有自己拥有的 Actor）；PL 模式与玩家本人同账号、同浏览器会话，默认只监听+推荐，玩家明确同意后一键执行（`execute-turn --no-gm`、`advance=false`），不写账本、不替玩家过回合。离线自测 34 项通过；真实玩家账号待实测。
v0.3.4 — 2026-12-19。新增 **[DEPENDENCIES.md](DEPENDENCIES.md)**：ArcaneDesk CLI（必需）+ 上游技能、**5E 不全书搜索服务**（可选）的完整安装/配置/验证/排障；ONBOARDING 与 `fvtt-onboarding` SKILL §1（含 §1.5 不全书步骤、`FVTT_RULES_URL` / `DATA_JS` 客户端变量）同步；`fvtt-check.ps1` 顺带探测 5E 不全书服务与 Python+Pillow（可选，只提示、不计 FAIL）。
v0.3.3 — 2026-12-19。`fvtt-actor-create` 增加**模板类型判断**：默认一律建 NPC 模板（`actorType=npc`，怪物/NPC/普通角色）；只有用户明确说“玩家角色 / 冒险者 / 给自己（队友）车卡 / PC / 我的角色”之类才建 `character`；含糊就按 NPC 并在交付时说明；`actor-get` 回读 `type` 核对；`fvtt-build-actor-create.ps1` 的输出加 TEMPLATE 提示行。
v0.3.2 — 2026-12-19。`fvtt-make-token.py` / SKILL：**找不到脸或主体无脸时的降级**——新增 `--subject` 主体锚点框（语义同 `--face`，输出 `cropMode=subject`）；脚本不做人脸检测、判断靠看图；无脸主体按锚点框居中，多主体/分不清/图太糊则问用户，用户不选就跳过 token（不硬猜、不上传错误头像）。
v0.3.1 — 2026-12-19。`fvtt-make-token.py` 强调并强制**面部居中**：新增 `--face "x,y,w,h"`（头部框：发顶→下巴）自动把脸放到画布正中心、头高占 512 画布的 40%（约可见圆的 47%）；不给取景参数直接 `FRAMING_REQUIRED`，不再默默中心裁切；输出 `faceCheck`（居中偏差/头高占比/离圆环余量）；SKILL §3 加了硬要求、错误示范与 `read_image` 复核清单；旧样例作废。
v0.3.0 — 2026-12-19。新增 `fvtt-actor-create`：创建 Actor 的流程 + “没头像时询问用户 → 裁 512×512 → 圆环 PNG 蒙版 → 圆形 token”步骤；自带 `fifthed_border_medium.png` 边框素材（授权未核实，见 skill 的 assets/README.md）与 `fvtt-make-token.py` / `fvtt-build-actor-create.ps1` / `fvtt-actor-set-token.ps1`。`n新增新用户入口（`fvtt-onboarding` 技能 + `ONBOARDING.md` + `onboard.ps1`/`check.ps1`/`fvtt-check.ps1`/`fvtt-launch-chrome.ps1`）；同步工作区最新技能（含 `fvtt-active-effects`、`fvtt-deputy-template.ps1`、后台节流 bring-front 等实测更新）。
v0.1.0 — 2026-12-19。基于作者本机实测整理；可迁移化后的首版（10 个技能）。

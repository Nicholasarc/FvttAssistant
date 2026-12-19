---
name: fvtt-onboarding
description: FVTT 套组的统一新用户入口（第一次用先读）：每次会话启动先问用户身份（DM 默认 / PL 玩家，用 fvtt-mode.ps1 记录）；DM 首次接入向用户要 FVTT 网址、GM 账号、系统/模块、想做的第一件事，装技能、写 .fvtt-assistant.json、起独立调试 Chrome（用户自己登录）、跑只读体检，再路由到业务 skill；PL 身份（-Mode pl，不启动浏览器、用用户本人已登录的浏览器，权限由 Foundry 决定）见 fvtt-pl-mode / PL-MODE.md。当用户第一次接入自己的 Foundry、问“怎么开始/需要我提供什么/GM 账号怎么给/怎么装这套 skill”时使用。
---

# FVTT 套组 · 新用户入口

目标：让没用过的人在自己的 Foundry 世界里**先跑通一次真实只读调用**，再按需要装可选模块、进入具体业务。
第一次不要背技能表，只做三件事：**要信息 → 接上 → 只读验证**。

> **每次会话启动第一件事：问用户身份** ——「这次您是 DM（默认）还是 PL（玩家）？」。未回答/默认 → DM；用户答 PL → 先运行 `scripts\fvtt-mode.ps1 -Mode pl`（DM 用 `-Mode dm`），再走 `fvtt-pl-mode`。**每次启动都重新问，不沿用上次答案**；只有首次接入且还没有配置文件时，才接着走下面的 onboarding（其中的 `onboard.ps1` 也会问身份）。
>
> - **DM 身份**：按下面的 GM 流程（要 GM 账号、起专用调试 Chrome、doctor 体检）。
> - **PL 身份**：不要向用户要 GM 账号、不要起专用调试 Chrome。用用户本人**已登录的浏览器会话**（同一账号、同一窗口，不另开），配置 `"mode": "pl"`（或 `onboard.ps1 -Mode pl -TargetUrl <网址> -Workspace <目录>`，PL 身份不启动浏览器）；体检 `fvtt-check.ps1` 在 `mode=pl` 时走 `--no-gm` 只读分支（账号/dnd5e/midi/可访问 Actor，不再因账号是 GM 判 FAIL）。`fvtt-pl-mode` 不再设字段白名单、不拒绝 GM 账号——实际可写范围由 Foundry 账号权限决定。详见包根 `PL-MODE.md`。

## 0. 向用户要什么

| # | 信息 | 必填 | 说明 |
|---|---|---|---|
| 1 | FVTT 游戏网址 | 是 | 用户浏览器**进入游戏后**地址栏的完整 URL，形如 `https://host/game` 或 `http://192.168.1.20:30000/game`。不要猜；托管服（Forge 等）照抄地址栏。 |
| 2 | 给 agent 用的 GM 账号 | 是 | 在目标世界里角色为 **Gamemaster** 的账号。推荐**单独建一个专用账号**（如 `AI-GM`），停用即可收回权限，不占日常账号。只需要账号名和“它是 GM”；**密码、验证码、恢复码、token 一律不要**——由用户本人在专用调试 Chrome 窗口里输入并登录。 |
| 3 | 想先做的第一件事 | 是 | 默认建议：**连接验证**。之后可选：布一场遭遇 / 战斗代操 / 导入怪物法术 / 人物卡翻译 / 中文化诊断。 |
| 4 | 系统与模块版本 | 建议 | Foundry 版本、是否 dnd5e 及版本、已装模块（midi-qol / DAE / ActiveAuras / times-up / Plutonium / Babele）。**用户不清楚就写“不清楚”，不要逼问**：接上后 `doctor` 和模块探测读实际值。 |
| 5 | 运行环境 | 建议 | Windows + PowerShell 7 + Node.js 24.x + 本机 Chrome；工作区目录。缺什么脚本会提示。 |
| 6 | 可选数据源 | 可选 | 5E 不全书搜索服务（规则原文/中文译名，默认 `http://127.0.0.1:13000`）。不装不影响接入。 |

**可直接发给用户的话术：**

> 为了让我能操作你的 Foundry 世界，请给我三样东西：
> 1. 你的 FVTT 游戏网址（进游戏后地址栏那个以 `/game` 结尾的完整地址）；
> 2. 一个给 agent 用的 GM（Gamemaster）账号名——建议单独建一个，比如 `AI-GM`。**不要发密码**：我会在你本机打开一个专用调试 Chrome 窗口，你自己在里面登录；
> 3. 你想先让我做什么（默认先做连接验证）。
> 系统/模块版本知道就顺便说一句，不清楚也没关系，我会自己读。请按下面这张卡填好发我：

```text
【FVTT 接入信息卡】
- FVTT 网址：
- agent 用的 GM 账号：          （密码我自己在调试 Chrome 里输）
- 想先做：连接验证 / 布怪 / 战斗代操 / 导入 / 翻译 / 中文化诊断
- 系统与模块：Foundry=?  dnd5e=?  midi-qol=?  DAE=?  ActiveAuras=?  Plutonium=?
- 工作区目录：
- 其它（5E 不全书等）：
```

缺 1/2/3 时只问缺失项。4/5 缺了可以先往下走，由脚本和只读探测补齐。

## 1. 环境自检与依赖安装（只读检查；装东西前先征得同意）

```powershell
node --version               # 上游要求 Node.js 24.x
arcanedesk-cli --version     # 期望 >= 0.3.0（本包基线 0.3.1）
$PSVersionTable.PSVersion    # 需要 PowerShell 7
```

缺什么就告诉用户并给安装命令，**先征得同意**再装：

- **Node.js 24.x**：从 https://nodejs.org/ 装；`node --version` 核对是否为 `v24.x`。
- **arcanedesk-cli（必需，连接 Foundry 的底座）**：

  ```powershell
  npm install -g @arcanedesk-cli/cli@latest
  arcanedesk-cli --version
  ```

  已装旧版：`arcanedesk-cli update cli --json`（上游文档口径）再核对；装完找不到命令就重开终端。
- **上游技能（建议装；是“先读”文档，不随本包分发）**：`arcanedesk-cli`、`arcane-cli-shared`、`arcane-cli-troubleshooting`。按上游 `arcanedesk-cli/setup.md`：
  1. 单入口技能用官方 Skills CLI：`npx skills add tanis90/arcanedesk --skill arcanedesk-cli --agent <你的agent> --copy -g -y`（不带 `-g` 为项目级；其它 agent 可去掉 `--agent` 交互选择）。
  2. 领域技能：`arcanedesk-cli skill pull --out <目录>`（更新同一受管目录加 `--update`；`--offline` 只用于明确要 CLI 内置 baseline）。CLI 不写 agent 的 skills 目录，需按平台约定放到 skills 目录（本工作区为平铺 `<工作区>\.agents\skills\arcane-cli-shared\SKILL.md` 这样）。
  3. 查状态：`arcanedesk-cli setup --json`（看 `skills.installedValid` 等；只说明安装，不等于已连上 Foundry）。
  **缺上游文档不影响脚本运行**，能连上就先连。
- **Chrome**：默认自动找常见安装路径；不行就 `-ChromePath <chrome.exe>` 或设 `FVTT_CHROME`。
- **Python 3 + Pillow（可选，做 token 头像时需要）**：`pip install pillow`；验证 `python -c "import PIL; print(PIL.__version__)"`。

### 1.5 可选：5E 不全书搜索服务（规则原文/译名速查、人物卡翻译查名）

不装不影响连接、战斗、布怪、导入、token。用户要做规则速查或人物卡翻译时，先问要不要装，再按下面做（仓库 https://github.com/DND5eChm/5echmweb_search ，完整配置见其 README）：

```powershell
# 装到独立目录（别放进技能包），例如 D:\tools\5echmweb_search
cd D:\tools
git clone https://github.com/DND5eChm/5echmweb_search.git   # 没 git 就下载 ZIP 解压
cd .\5echmweb_search
npm install
npm start          # 默认监听 http://127.0.0.1:13000
```

- **首次启动会自动下载索引**（仓库里没有 `data.js` 时；也支持放好 `data.js` / `data.js.zip` 自动加载），下载+加载完才开始监听，可能要等一会儿；Windows 也可 `npm install` 后双击 `start.cmd`。保持该终端开着。
- 仓库 `config.js`/同名环境变量：`PORT`（默认 13000）、`DATA_JS_PATH`、`DATA_DOWNLOAD_URL` / `GITHUB_DATA_URL`（换下载源/加速）、`GITHUB_TOKEN`（可选，避免 GitHub API 匿名限流）、`DATA_UPDATE_INTERVAL_MS`。
- **本包客户端变量**：`FVTT_RULES_URL` = 搜索服务地址（默认 `http://127.0.0.1:13000`；`fvtt-rules-lookup.ps1` 与 `fvtt-actor-translate/scripts/lookup-term.ps1` 用）；`DATA_JS`（或 `FIVE_E_DATA`）= `data.js` 路径（`fvtt-actor-translate` 的本地查名 `lookup-name.js` 用）。
- 仓库 README 的 GitHub Webhook 是公网自动更新用的，本机个人用**不需要**配，也别把本地服务暴露公网。

验证（另开终端）：

```powershell
Invoke-RestMethod "http://127.0.0.1:13000/api/search?keyword=%E6%8E%A9%E6%8A%A4&pageSize=1" | ConvertTo-Json -Depth 4
pwsh -File <工作区>\.agents\skills\fvtt-deputy-dm\scripts\fvtt-rules-lookup.ps1 -Keyword "掩护" -Max 3
$env:DATA_JS = "D:\tools\5echmweb_search\data.js"   # 可选：给人物卡翻译本地查名
```

- `fvtt-rules-lookup.ps1` 输出 `TOTAL n` + 标题/摘要 = 成功；报 `RULES_LOOKUP_FAILED` → 服务没起/还在下载索引/端口或地址不对（看启动终端；端口改过就设 `FVTT_RULES_URL`）。
- `check.ps1` / `fvtt-check.ps1` 会顺带探测不全书服务与 Python+Pillow（可选，只提示、不计失败）。

## 2. 一条命令接入（首选）

```powershell
pwsh -File <包根>\onboard.ps1
```

`onboard.ps1` / `fvtt-onboard.ps1` 依次做：

1. 检查 PowerShell 7 / Node / arcanedesk-cli / Chrome（缺了只报告，不替你装）。
2. 把本包的 `fvtt-*` 复制到 `<工作区>\.agents\skills\`（默认工作区=当前目录；已被改过的同名 skill 先备份到 `<工作区>\.fvtt-assistant\backup\skills-<时间戳>\`）。
3. 问 FVTT 网址并写 `<工作区>\.fvtt-assistant.json`（已有配置则保留/合并，`-Force` 才覆盖网址）。
4. 起**专用调试 Chrome**（独立 user-data-dir + 本地调试端口），打开游戏网址。
5. 等用户在该窗口自行登录（按回车继续），然后调 `fvtt-check.ps1` 做只读体检。

常用参数：`-TargetUrl <url>`（免提问）、`-Workspace <目录>`、`-CdpPort 9333`、`-ChromePath <chrome.exe>`、`-NoWait`（起完 Chrome 就退出，不等待/不体检）、`-NoLaunch`（只装技能+写配置）、`-SkipInstall`、`-Force`。`profile` 默认读现有配置/`FVTT_PROFILE`/`foundry`（Foundry 直连固定 foundry）。

Agent 驱动（不阻塞）：先 `onboard.ps1 -TargetUrl <url> -Workspace <dir> -NoWait`，用户登录后自己跑：

```powershell
pwsh -File <工作区>\.agents\skills\fvtt-onboarding\scripts\fvtt-check.ps1 -ConfigPath <工作区>\.fvtt-assistant.json
```

单独起 Chrome：`...\fvtt-onboarding\scripts\fvtt-launch-chrome.ps1 -ConfigPath <工作区>\.fvtt-assistant.json`（支持 `-DryRun` 只打印计划）。

手动等价步骤（脚本不可用时）：

- 复制技能：`pwsh -File <包根>\install.ps1 -SkillsDir <工作区>\.agents\skills`
- 写 `<工作区>\.fvtt-assistant.json`（字段见包根 `config.example.json`）：

| 字段 | 含义 |
|---|---|
| `targetUrl` | 游戏页完整地址（`.../game`）。所有脚本只从这里取，不猜地址。 |
| `cdpPort` | 专用调试 Chrome 的 `--remote-debugging-port`，默认 9333，只监听 127.0.0.1。 |
| `profile` | ArcaneDesk 的页面档位过滤（Foundry 直连固定 `foundry`）；**不是** Chrome 用户目录。 |
| `stateDir` | 临时脚本/收据/tag 表目录，相对配置文件所在目录。 |
| `ledgerDir` | 战斗账本镜像目录。 |

环境变量可覆盖：`FVTT_TARGET_URL`、`FVTT_CDP_PORT`、`FVTT_PROFILE`、`FVTT_ASSISTANT_CONFIG`（配置文件路径）。
- 起 Chrome（手动命令见 `fvtt-arcanedesk-local/SKILL.md`）：`chrome.exe --remote-debugging-port=<cdpPort> --remote-debugging-address=127.0.0.1 --user-data-dir="%USERPROFILE%\.fvtt-assistant\chrome-profile" --no-first-run --no-default-browser-check --new-window <targetUrl>`

## 3. 只读体检（必须真实跑一次）

`fvtt-check.ps1` 只读：本地环境 + `tabs` + `doctor` + `world-info` + 只读模块清单（debug-eval）。`-LocalOnly` 只看本机环境，`-Json` 出机器可读结果；退出码 0=无 FAIL，1=有 FAIL。

判定要看具体字段，不要只看整体 ok：

- `tabs`：有 `foundryCandidate: true` 的标签页；若只有 `foundryLoginCandidate` 或什么都没有，分别处理（见 §6）。
- `doctor` 的 `data.diagnostics`：`ready`、`user.isGM`、`system.id === "dnd5e"`、`modules.midiQol`、`foundryVersion`、`system.version`、`world.title`。
- **`doctor` 整体 `ok:false` / 退出码 1 可能只是缺 midi-qol**（它把 ready+GM+dnd5e+midiQol 一起算 healthy）。没有 midi-qol 时连接仍可能完全正常，只影响战斗类技能。
- `world-info`：`modules`/`moduleVersions` 里的 midi-qol、dae、times-up、socketlib。
- 模块清单：看 `midi-qol`、`dae`、`times-up`、`ActiveAuras`/`auraeffects`、`plutonium`、`babele` 是否 active 及版本。

报告给用户时要具体：“已接上：世界 <title>，Foundry <版本>，dnd5e <版本>，用户 <name>（GM），midi-qol 13.x 有/无”。**没验证过的不要报成功**；只说已安装不算已连接。

第一个只读演示（体检通过后，可选）：

```powershell
pwsh -File <工作区>\.agents\skills\fvtt-combat-dm\scripts\fvtt-battle-state.ps1
```

没在战斗时输出 `NO_ACTIVE_COMBAT` 就说明通路正常（若 midi-qol 未启用，本命令不适用，跳过）。

## 4. 接上之后：按第一件事路由

| 用户想做的事 | 读哪个 skill | 额外前置 |
|---|---|---|
| 连接、Chrome、doctor、debug-eval 细节 | `fvtt-arcanedesk-local`（先读 `arcane-cli-shared`） | 无 |
| 布怪/遭遇设计（XP 预算→选怪→站位） | `fvtt-encounter-design` | Plutonium 模块、dnd5e 2024 数据 |
| 从 5e.tools 导入怪物/法术/物品 | `fvtt-plutonium-import` | Plutonium 模块 |
| 战斗代操（怪物/NPC 或玩家角色） | `fvtt-combat-dm` + `fvtt-combat-pc` | midi-qol 13.x |
| 副 DM 账本/反应/传奇动作/AoE/移动/0HP | `fvtt-deputy-dm` | midi-qol 13.x |
| ActiveEffect、优劣势、光环 | `fvtt-active-effects` | DAE + midi-qol；光环要 ActiveAuras |
| 新建 Actor / 给没头像的 Actor 做 512 圆形 token 头像 | `fvtt-actor-create` | Python + Pillow（做图）；GM 账号（写入） |
| 改角色身上的物品/活动参数 | `fvtt-actor-item-crud` + `fvtt-dnd5e-data-model` | 无 |
| 中文化诊断（界面/合集） | `fvtt-dnd5e-locale` | Babele 相关模块 |
| 人物卡 JSON 汉化 | `fvtt-actor-translate` | 可选 5E 不全书 |
| 规则原文/中文译名速查 | `fvtt-deputy-dm/scripts/fvtt-rules-lookup.ps1` | 可选 5E 不全书服务 |

**不要一次让新用户装一堆可选模块**：先只读跑通，再按他的第一件事补一个模块、复测。

## 5. 权限与安全边界

- GM 角色是写操作必需；非 GM 账号只读也许能连上，但写入会被拒（`ACTION_FORBIDDEN`）。推荐专用 GM 账号，任务结束可改密/停用。
- 不向用户索要密码、验证码、token、cookie；不代填登录表单；不读 `sessionStorage`。登录永远由用户在专用调试 Chrome 窗口里完成。
- 专用 Chrome 是独立进程 + 独立 `--user-data-dir` + 本地调试端口，**不碰用户日常浏览器**；关掉它即断连。
- 任何写入（改角色/场景/战斗/导入/effect）前展示摘要并取得**当次**确认；`--yes` 不等于用户确认。
- 不确定的写入（`indeterminate` / `RUNTIME_INTERRUPTED`）**禁止重放**，先回读对账。
- 不要把世界数据、截图、token 发到对话或写进 skill。

## 6. 体检报错对照

| 现象 | 含义 | 处置 |
|---|---|---|
| 找不到 `arcanedesk-cli` | 没装或不在 PATH | 征得同意后 `npm install -g @arcanedesk-cli/cli@latest`，确认 Node 24.x |
| `tabs` 连不上 / CDP 错误 | 调试 Chrome 没起、端口不对、或该 profile 已有旧进程 | 跑 `fvtt-launch-chrome.ps1`；核对 `cdpPort`；把**专用** Chrome 窗口全部关掉重起；别动日常浏览器 |
| 没有 `foundryCandidate` | 调试窗口没开游戏网址 / `targetUrl` 协议或端口不对 | 在调试窗口打开该网址；`arcanedesk-cli --port <p> tabs` 看候选；必要时核对 `targetUrl` |
| `LOGIN_REQUIRED` / 停在登录页 | 未登录或有登录页 | 请用户在调试窗口自己登录（含双重验证），再重跑体检 |
| `isGM:false` | 当前是 Player/Trusted 等非 GM 账号 | 退出，换专用 GM 账号登录（Foundry 里用户角色选 Gamemaster） |
| `ready:false` / 等到超时 | 世界还在加载、卡在弹窗或系统未就绪 | 看调试窗口画面，请用户处理弹窗后重试 |
| `midiQol:false` | 没启用 midi-qol 13.x | 不是连接失败；备团/导入/翻译仍可用。要用战斗类再启用 midi-qol 13.x 并复测 |
| 没有 `plutonium` | 导入/遭遇设计不可用 | 在世界里启用 Plutonium 模块 |
| 没有 `dae`/`ActiveAuras`/`times-up` | 高级效果/光环/到期自动化不可用 | 只影响 `fvtt-active-effects` 等对应功能 |
| 跑工作流很慢 | 调试标签页在后台被 Chrome 节流 | 相关技能会 `bring-front`；或手动 `arcanedesk-cli ... bring-front` |
| Node 不是 24.x | 与上游要求不符 | 升级到 Node 24.x 再试 |
| `RULES_LOOKUP_FAILED` / 不全书查不到（可选件） | 5E 不全书搜索服务没起、还在下载索引、或端口/地址不对 | 见 §1.5：在仓库目录 `npm start`，确认 `http://127.0.0.1:13000` 可达；自定义地址设 `FVTT_RULES_URL` |
| 人物卡翻译本地查名说没数据 | 没设 `DATA_JS` | 设 `DATA_JS`（或 `FIVE_E_DATA`）指向 `data.js`（见 §1.5） |

## 7. 交付给用户的收尾

- 报实际值（世界、版本、用户、GM、模块），FAIL/WARN 分开说。
- 给出下一步：推荐从“只读任务”开始（查战况、看角色卡），写入任务第一次先做小范围并确认。
- 提醒用户：专用调试 Chrome 窗口可以一直开着用于本次会话；不用时关闭即可。

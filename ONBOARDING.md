# 新用户从这里开始（FVTT 技能套组）

这套技能让 AI agent 在你的 **Foundry VTT（dnd5e）** 世界里干活：连接与体检、布怪/遭遇设计、导入怪物法术、战斗代操、副 DM 账本、角色卡维护与翻译等。
第一次用只需要先把**连接**打通；可选模块之后按需要再装。

> **每次会话启动先问身份**：agent 第一件事会问「这次您是 DM（默认）还是 PL（玩家）？」；未回答/默认按 DM。答 PL 后用 `fvtt mode pl` 切换（答 DM 用 `fvtt mode dm`）；`fvtt onboard`（或 `onboard.ps1`）交互运行时也会先问。`mode=pl` 与 GM/副 DM 命令严格硬隔离（`PL_MODE_BLOCKED`），且 PL 强制非 GM 账号、防超游读遮罩与叙事写白名单。
>
> **你是玩家？** 请看 [PL-MODE.md](PL-MODE.md)：运行 `fvtt onboard --mode pl --target-url <网址>` 或 `fvtt launch` 启动独立的 `chrome-profile-pl` 专用窗口（不碰日常浏览器），用你的玩家（非 GM）账号登录即可。能力：改自己角色卡的叙事文本（`fvtt actor set`）、监听自己的回合、战术推荐、确认后一键执行。

## 一、先准备三样东西

| # | 需要你提供的 | 怎么准备 |
|---|---|---|
| 1 | **FVTT 游戏网址** | 你用浏览器**进入游戏后**地址栏里的完整地址，通常以 `/game` 结尾，例如 `https://dnd.example.com/game`、`http://192.168.1.20:30000/game`。自建服带端口；托管服（The Forge 等）照抄地址栏。 |
| 2 | **一个给 agent 用的 GM 账号** | 在目标 Foundry 世界里角色为 **Gamemaster** 的账号。**推荐单独建一个专用账号**（如 `AI-GM`）：使用完停用即可收回权限，也不占用你的日常账号。<br>**只需要把账号名告诉 agent，不要发密码。** 登录由你在 agent 拉起的专用调试 Chrome 窗口里自己完成（有验证码/两步验证也一样）。 |
| 3 | **想先做的第一件事** | 建议选“连接验证”。之后可以说：布一场遭遇 / 战斗代操 / 导入怪物法术 / 翻译人物卡 / 中文化诊断。 |

选填（不清楚可以不填，接上后脚本和只读探测会读出实际值）：

- Foundry 版本、是否 dnd5e 及版本；已装模块：`midi-qol`、`DAE`、`ActiveAuras`、`times-up`、`Plutonium`、`Babele`。
- 本机环境：Windows + PowerShell 7 + Node.js 24.x + Chrome；你想在哪个工作区目录里用（默认当前目录）。
- 可选数据源：**5E 不全书**搜索服务（规则原文/中文译名；默认 `http://127.0.0.1:13000`），只影响规则速查和人物卡翻译；安装/启动/验证见 [DEPENDENCIES.md](DEPENDENCIES.md) B 节。

### 发给 agent 的“接入信息卡”（复制填空）

```text
【FVTT 接入信息卡】
- FVTT 网址：
- agent 用的 GM 账号：          （密码我自己在调试 Chrome 里输）
- 想先做：连接验证 / 布怪 / 战斗代操 / 导入 / 翻译 / 中文化诊断
- 系统与模块：Foundry=?  dnd5e=?  midi-qol=?  DAE=?  ActiveAuras=?  Plutonium=?
- 工作区目录：
- 其它（5E 不全书等）：
```

如果你直接把整个包交给 agent，可以这样说：

> 请先读这个包里的 `ONBOARDING.md`（安装后读 `.agents\skills\fvtt-onboarding\SKILL.md`），按流程把我的 Foundry 世界接上。下面是我的信息卡：……

## 二、两条上手路径（选一条）

### 路径 A：自己跑一键引导（推荐）

需要：**Node.js 24.x + Chrome**（自 v1.0.0 起全套能力——连接/体检/场景/角色/Token/汉化/DM 与 PL 战斗引擎——均 100% 原生直连 CDP，**零第三方 npm 依赖、零外部 CLI 依赖**，无需安装外部上游工具或上游 Skill，详见 **[DEPENDENCIES.md](DEPENDENCIES.md)**）。

然后在仓库/包目录里运行：

```powershell
fvtt onboard
# 或包根兼容入口: pwsh -File .\onboard.ps1
```

（如果被执行策略拦住：`pwsh -ExecutionPolicy Bypass -File .\onboard.ps1`。）

脚本会依次：检查本机环境 → 把 `fvtt-*` 技能装到 `<工作区>\.agents\skills\` → 问你的 FVTT 网址并写 `.fvtt-assistant.json` → 起**专用调试 Chrome** → 等你在那个窗口里用 GM 账号登录 → 回到终端按回车，跑只读体检并给出报告。

常用参数：`-TargetUrl "https://host/game"`（免提问）、`-Workspace D:\my-world`、`-CdpPort 9333`、`-ChromePath <chrome.exe>`、`-NoWait`（起完 Chrome 就退出）、`-NoLaunch`（只装技能写配置）、`-SkipInstall`、`-Force`。

### 路径 B：把包和工作区交给 agent，让它来做

把包路径和信息卡发给 agent，或者把这个 zip 解压后直接对 agent 说“按 ONBOARDING.md 帮我接入”。agent 会读 `ONBOARDING.md` / `fvtt-onboarding` 技能，用同样的脚本或手动步骤把连接装好，并回报实测结果。

## 三、脚本会做什么 / 不会做什么

**会**

- 在本机装技能、写 `<工作区>\.fvtt-assistant.json`（只有网址/端口/目录，没有账号密码）。
- 用独立 `--user-data-dir`（默认 `%USERPROFILE%\.fvtt-assistant\chrome-profile`）+ 本地调试端口（默认 `9333`，只监听 `127.0.0.1`）起一个独立的调试 Chrome 窗口，打开你的游戏地址。**不碰你日常用的浏览器。**
- 原生 CDP 只读体检（`fvtt check`）：检测 CDP 端口/页签、Foundry 就绪态、世界与系统版本、当前用户是否 GM/非 GM、已启用模块清单等。
- 只是“体检”的东西不会写世界数据；真正的写操作（改角色/场景/战斗/导入/effect）都要先给你看摘要、得到你当次确认才执行。

**不会**

- 不会索要、记录、代填你的账号密码、验证码、token、cookie；登录永远是你自己在调试 Chrome 窗口里操作。
- 不会猜服务器地址：地址只来自你填的 `targetUrl` / `FVTT_TARGET_URL`。
- 不会替你自动安装系统级软件（缺 Node / CLI / Chrome 只报告并给命令）。

## 四、体检通过的标准

终端最后会输出一张表，`[ OK ]` 是正常、`[WARN]` 是按需处理、`[FAIL]` 是必须先解决。
“接入通过”至少要看到：

- `CDP` 通过：调试 Chrome 可达，匹配到 Foundry 标签页（不是停在登录页）。
- `Foundry` 通过：`ready=true`，显示世界名与 Foundry / dnd5e 版本。
- `账号` 通过：当前用户是 GM。
- `系统` 通过：dnd5e。
- `midi-qol`：有 → 战斗类技能可用；没有只是 `[WARN]`——**不代表连接失败**，备团/导入/翻译仍可用。`doctor` 整体可能因此返回 `ok:false`，看分项即可。

想随时再体检一次：

```powershell
fvtt check
# 指定配置文件时：
fvtt check --config <工作区>\.fvtt-assistant.json
# 包根兼容入口：
pwsh -File .\check.ps1
```

## 五、接上之后做什么

仓库已收束为 **4 个精简顶层技能**（全能力由统一 CLI `fvtt` / `fvtt-dm` / `fvtt-pl` 驱动）：

| 你想做的事 | 需要的模块 | 读哪个技能（已装在 `.agents\skills\`） | 常用 CLI 入口 |
|---|---|---|---|
| 身份切换、首次接入、独立 Chrome、排障 | — | `fvtt-onboarding`（及 `references/cdp-local.md`） | `fvtt mode` / `fvtt onboard` / `fvtt launch` / `fvtt check` |
| 备团布场、遭遇预算、Plutonium 导入、副 DM 战斗/账本/反应/AoE/Effect/规则速查 | midi-qol 13.x（战斗）、Plutonium（导入）、DAE/ActiveAuras（效果/光环） | `fvtt-dm` | `fvtt-dm scene` / `token` / `encounter` / `plutonium` / `state` / `watch` / `action` / `run` / `ledger` / `effect` |
| 玩家模式防超游战况、回合监听、能力画像、持续辅助、推荐与确认执行 | midi-qol 13.x（一键执行） | `fvtt-pl` | `fvtt-pl status` / `watch` / `bind` / `assist` / `report` / `recommend` / `execute` |
| 角色卡查看/编辑（PL 自动收紧至 16 个叙事白名单）、物品 CRUD、建卡、头像制作、离线汉化 | Python + Pillow（做头像）；可选 5E 不全书（汉化） | `fvtt-actor` | `fvtt actor list/show/set/item/create/make-token`、`fvtt translate` |

第一个只读演示：让 agent “读一下当前战况”即可；没在战斗时会得到 `NO_ACTIVE_COMBAT`，通路正常。

**建议**：先只读跑通，再按你的第一件事只补那一个模块（并复测），不要一开始装一堆可选模块。

## 六、常见卡点

| 现象 | 怎么办 |
|---|---|
| 找不到 `fvtt` 命令 | 确认已运行 `npm i -g <tgz>` 或 `install.ps1`；若未写入全局 PATH，可直接用 `node <cli目录>\bin\fvtt.ts` |
| 连接 CDP 失败 / 找不到页签 | 运行 `fvtt launch`（DM 默认 `9333`，PL 默认 `9334`）；把**专用**调试 Chrome 窗口关掉重起；确认端口没被占用 |
| DM / PL 切换后连到另一身份窗口 | 运行 `fvtt mode dm` / `fvtt mode pl`（默认端口会在 `9333` ↔ `9334` 间自动联动，或在配置中分别指定 `dmCdpPort` / `plCdpPort`） |
| 页面停在登录 | 在调试 Chrome 窗口里自己登录（含双重验证），重跑 `fvtt check` |
| 当前用户不是 GM（或 PL 模式登录了 GM） | 退出并切换对应账号，或用 `fvtt mode dm` / `fvtt mode pl` 切换身份 |
| 缺 midi-qol / Plutonium / DAE 等 | 只影响对应功能；在世界里启用对应模块后重跑 `fvtt check` |
| 想改网址/端口 | 直接改 `<工作区>\.fvtt-assistant.json` 的 `targetUrl` / `cdpPort`（或 `dmCdpPort` / `plCdpPort`），或重跑 `fvtt onboard --target-url ... --port ...` |

更详细的分支与排障（由 agent 阅读）：`skills\fvtt-onboarding\SKILL.md`。环境要求与技能清单见 `README.md`；手动安装见 `install.ps1` 与 `README.md`。

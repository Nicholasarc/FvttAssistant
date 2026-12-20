# 依赖与可选组件安装（ArcaneDesk CLI / 5E 不全书）

> 一句话：**必需** = Node.js 24.x + Chrome（连接体检、场景、Token、账本、移动、模板、Effect、监听、角色 CRUD/建卡/传图、Plutonium 导入、规则与汉化均已原生直连 CDP）；**战斗执行当前外部依赖** = `arcanedesk-cli`（仅用于战斗动作委托，计划在下一阶段原生替换）；**可选** = 5E 不全书（规则原文/译名/离线汉化）、Python + Pillow（裁切圆环 token 与底图格网预览）。
> **外部资源独立原则**：本包（零运行时依赖的 `cli/` 薄 CLI）**绝不打包或再分发** `arcanedesk-cli` 与 5E 不全书引擎——它们始终作为独立外部依赖由用户按本文档自行安装与更新。
> 本套件已完成全量 CLI 化，**不再要求安装任何上游 `arcane-*` Skill 文档**。

## A. ArcaneDesk CLI（必需，连接 Foundry 的底座）

### A1. 前置

- Windows 10/11 + PowerShell 7（`pwsh --version`；没有就从 https://github.com/PowerShell/PowerShell/releases 装）。
- **Node.js 24.x**（`node --version` 应显示 `v24.x`；上游 `arcanedesk-cli/setup.md` 要求 24.x；从 https://nodejs.org/ 安装）。npm 随 Node 一起装。
- Chrome（默认找常见安装路径；否则 `-ChromePath` 或环境变量 `FVTT_CHROME`）。

### A2. 安装 / 升级 CLI

```powershell
npm install -g @arcanedesk-cli/cli@latest
arcanedesk-cli --version        # 期望 >= 0.3.0；本包基线 0.3.1
```

- 已装旧版要升级：`arcanedesk-cli update cli --json`（上游文档口径），然后再 `--version` 核对。
- 装完提示找不到命令：重开一个终端再试。

### A3. 上游技能（不再需要）

完成 v0.7.0 全量 CLI 化后，所有操作均通过本仓库的 `fvtt` / `fvtt-dm` / `fvtt-pl` / `fvtt actor` / `fvtt translate` 执行，**不再需要安装上游 `arcanedesk-cli` / `arcane-cli-shared` / `arcane-cli-troubleshooting` 等 Skill 副本**（本包也不包含、不复制任何上游 Skill）。

若你仍希望自行手工调试底层 `arcanedesk-cli`，可按上游官方文档另行安装；日常使用本套件直接运行 `fvtt check` 验证接入即可。

### A4. 常见问题

| 现象 | 处置 |
|---|---|
| `npm` / `arcanedesk-cli` 找不到 | 确认 Node 24.x 已装并重开终端；`npm i -g @arcanedesk-cli/cli@latest` |
| `arcanedesk-cli --version` 低于 0.3.0 | 升级 CLI 后再试；本包的 `actor-create` 等直连命令是 0.3.1 基线 |
| `arcanedesk-cli setup --json` 的 skills 状态不可信 | 按上游 `arcanedesk-cli/setup.md` 重装/更新；不要手改锁文件 |
| 连接类报错（CDP/登录/目标页） | 不是安装问题：看 `fvtt-onboarding/SKILL.md` §6 或 `check.ps1` 输出 |

## B. 5E 不全书搜索服务（可选）

仓库：https://github.com/DND5eChm/5echmweb_search
用途：给 `fvtt-deputy-dm/scripts/fvtt-rules-lookup.ps1`（规则原文速查）和 `fvtt-actor-translate/scripts/lookup-term.ps1`（中文译名）提供本地 HTTP 检索，默认 `http://127.0.0.1:13000`；人物卡翻译的本地查名脚本（`lookup-name.js` 等）直接读 `data.js`（环境变量 `DATA_JS` 或 `FIVE_E_DATA`）。

### B1. 准备

- Node.js + npm（本机实测 Node v24.19）；git 可选（没有就下载仓库 ZIP）。
- 选一个自己的目录，例如 `D:\tools\5echmweb_search`（**不要**放进本技能包里，它是独立的第三方项目，按它自己的许可使用）。

### B2. 安装与首次启动（Windows PowerShell）

```powershell
cd D:\tools
git clone https://github.com/DND5eChm/5echmweb_search.git
cd .\5echmweb_search
npm install
npm start
```

- 没有 git：打开仓库页面 → Code → Download ZIP → 解压 → 在该目录执行 `npm install`、`npm start`。
- **首次启动会自动下载索引**：仓库里没有 `data.js` 时，服务先按 `config.js` 里的下载直链下载 `data.js`（或 `data.js.zip` 自动解压）再监听端口，可能等一会儿；本地已有 `data.js`（或 `data.js.zip`）会直接加载。
- 也可以 `npm install` 后双击仓库里的 `start.cmd`（Windows）。
- 运行期间保持该终端开着；`Ctrl+C` 停止。要开机自启可自己用任务计划/服务托管。
- 想换端口：`$env:PORT=13001; npm start`，并同步设置下面的 `FVTT_RULES_URL`。

### B3. 常用配置（仓库 `config.js` 或同名环境变量）

| 变量 | 说明 |
|---|---|
| `PORT` | 服务端口，默认 `13000` |
| `DATA_JS_PATH` | 索引文件路径，默认仓库根目录 `data.js` |
| `DATA_DOWNLOAD_URL` / `GITHUB_DATA_URL` / `GITHUB_CONTENT_API_URL` | 换索引下载源/加速代理（首次下载失败时改这里） |
| `GITHUB_TOKEN` | 可选；避免 GitHub API 匿名限流 |
| `DATA_UPDATE_INTERVAL_MS` | 自动检查索引更新的周期，默认 6 小时 |
| `FVTT_RULES_URL` | **本技能包的客户端变量**（不是仓库的）：脚本查询的服务地址；默认 `http://127.0.0.1:13000` |
| `DATA_JS`（或 `FIVE_E_DATA`） | **本技能包的客户端变量**：`fvtt-actor-translate` 本地查名用的 `data.js` 路径 |

> 仓库 README 里的 GitHub Webhook 是给公网自动更新用的，本机个人使用**不需要**配置；不要把本地服务直接暴露公网。

### B4. 验证（另开一个终端）

```powershell
# 1) 服务本身：应返回 total / results（有“掩护”相关条目）
Invoke-RestMethod "http://127.0.0.1:13000/api/search?keyword=%E6%8E%A9%E6%8A%A4&pageSize=1" | ConvertTo-Json -Depth 4

# 2) 用本包的技能脚本查（先用 onboard 装好技能；<工作区> 换成你的目录）
pwsh -File <工作区>\.agents\skills\fvtt-deputy-dm\scripts\fvtt-rules-lookup.ps1 -Keyword "掩护" -Max 3

# 3) 人物卡翻译的本地查名（可选）
$env:DATA_JS = "D:\tools\5echmweb_search\data.js"
node <工作区>\.agents\skills\fvtt-actor-translate\scripts\lookup-name.js --brief "Aura of Protection"
```

- 想长期改地址：把 `FVTT_RULES_URL` 写进系统/用户环境变量；会话内临时改：`$env:FVTT_RULES_URL='http://127.0.0.1:13001'`。
- `check.ps1` / `fvtt-check.ps1` 体检时会顺带探测不全书服务是否可用（只提示，不计失败）。

### B5. 排障

| 现象 | 处置 |
|---|---|
| `RULES_LOOKUP_FAILED` / 连接被拒 | 服务没启动、还在下载索引、或地址/端口不对：看启动终端输出，确认 `http://127.0.0.1:13000` 可达；端口改过就设 `FVTT_RULES_URL` |
| 首次启动一直没监听 | 索引下载失败：编辑 `config.js` 的下载源，或手动放一份 `data.js`（/`data.js.zip`）到仓库根目录 |
| `NO_HITS` | 换更短/同义关键词，或去掉 `-TitleOnly` |
| 翻译脚本说没数据 | 设 `DATA_JS`（或 `FIVE_E_DATA`）指向 `data.js` |
| 端口被占 | `$env:PORT=13001; npm start` 并设 `FVTT_RULES_URL=http://127.0.0.1:13001` |

## C. 其它可选件

| 组件 | 何时需要 | 装法 |
|---|---|---|
| Python 3 + Pillow | `fvtt-actor-create` 裁 token 头像 | `pip install pillow`；验证 `python -c "import PIL; print(PIL.__version__)"` |
| Foundry 侧模块（世界内装） | midi-qol 13.x → 战斗/副 DM；Plutonium → 布怪/导入；DAE、ActiveAuras、times-up、auraeffects → 高级 effect/光环/到期；Babele → 中文化诊断 | 由 GM 在 Foundry 的模块管理里安装/启用（版本敏感，装后跑 `check.ps1`） |
| 5E 不全书（本包外第三方） | 规则原文/译名 / 人物卡翻译 | 见上面 B |

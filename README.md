# FVTT Assistant

一个面向 **Foundry VTT（D&D 5e）** 的桌面辅助工具与 Agent 技能包，同时支持 **DM（主持人）** 和 **PL（玩家）** 两种模式。

它的核心理念很简单：**把繁琐的重复操作和规则检索负担交给助手，把注意力留给跑团、扮演和故事本身**（详见 [PHILOSOPHY.md](PHILOSOPHY.md)）。

> **当前版本**：`v1.2.0` ｜ **实测基线**：Foundry `13.351` / dnd5e `5.3.3` / midi-qol `13.0.63`
> **特点**：100% 原生直连 Chrome CDP，**零第三方 npm 依赖、零外部 CLI 依赖**（已彻底脱离 `arcanedesk-cli`）。

---

## 你想怎么用它？

每次会话启动时，Agent 会先问你：**「这次你是 DM（默认）还是 PL（玩家）？」**，也可以随时用 `fvtt mode` 切换。

| 模式 | 适合谁 | 能帮你做什么 | 入口文档 |
|---|---|---|---|
| **DM / 副 DM** | 主持人 | 备团布场、Plutonium 导怪、遭遇预算、战斗代操与账本、移动测距、AoE 模板、ActiveEffect、规则速查、建卡与角色卡汉化 | [ONBOARDING.md](ONBOARDING.md) |
| **PL（玩家）** | 玩家 | 绑定角色与能力画像、防超游战况整理、回合提醒面板、行动推荐、确认后一键执行、自然语言维护自己的角色卡与法术 | [PL-MODE.md](PL-MODE.md) |

---

## 快速开始

### 1. 准备环境

**必需**（无需 `npm install`，无需安装 `arcanedesk-cli`）：

- **Windows 10/11** + **PowerShell 7**（`pwsh`）
- **Node.js 24.x**（直接使用原生 TypeScript 与内置 `fetch` / `WebSocket`）
- **Chrome** 浏览器
- 一个可登录的 Foundry VTT（dnd5e）世界（DM 模式建议使用专用 GM 账号；PL 模式强制使用非 GM 玩家账号）

**可选**（详见 [DEPENDENCIES.md](DEPENDENCIES.md)）：

- **midi-qol**（13.x）：战斗与副 DM 自动化依赖它；可选搭配 DAE、times-up、ActiveAuras 等。
- **Plutonium**：用于导入怪物与法术。
- **5E 不全书**本地搜索服务：用于规则原文速查和中文译名查询。
- **Python + Pillow**：用于裁切 512×512 圆环头像 token 和底图格网预览。

### 2. 一键接入（推荐）

在仓库/包根目录运行：

```powershell
pwsh -File .\onboard.ps1
# 安装好 CLI 后也可以直接运行：fvtt onboard
```

引导脚本会帮你依次完成：
1. 检查本机环境
2. 将技能安装到工作区的 `.agents\skills\`
3. 询问你的 Foundry 网址并生成 `.fvtt-assistant.json`
4. 启动一个**独立的调试 Chrome 窗口**（不碰你的日常浏览器），由你自己登录
5. 运行只读体检（`fvtt check`），确认连接和模块状态

> 常用参数：`-TargetUrl <url>`、`-Workspace <目录>`、`-CdpPort 9333`、`-NoWait`、`-NoLaunch`、`-Force`。给朋友分发或接入多种 Agent 客户端请看 [AGENT-SETUP.md](AGENT-SETUP.md)。

### 3. 切换身份

```powershell
fvtt mode        # 交互式选择 DM / PL
fvtt mode dm     # 切换到 DM 模式
fvtt mode pl     # 切换到 PL 模式
```

<details>
<summary><b>手动安装与配置文件说明</b>（点此展开）</summary>

1. 安装技能目录到 Agent 的 skills 目录：
   ```powershell
   pwsh -File .\install.ps1 -SkillsDir D:\your-workspace\.agents\skills
   ```
   （开发者可使用 `-LinkCli` 直连源码免复制。）
2. 在你的项目根目录创建 `.fvtt-assistant.json`（参考 [config.example.json](config.example.json)）：
   ```json
   {
     "mode": "gm",
     "engine": "native",
     "targetUrl": "http://localhost:30000/game",
     "cdpPort": 9333,
     "profile": "foundry",
     "stateDir": ".fvtt-assistant/state",
     "ledgerDir": ".fvtt-assistant/battles"
   }
   ```
   也可用环境变量覆盖：`FVTT_TARGET_URL`、`FVTT_CDP_PORT`、`FVTT_PROFILE`、`FVTT_MODE`、`FVTT_ASSISTANT_CONFIG`。
3. 启动独立调试 Chrome 并登录 Foundry：`fvtt launch`
4. 运行只读体检：`fvtt check`

</details>

---

## 包含的核心技能

本包只保留 **4 个精简核心 Skill**，深度文档放在各自的 `references/` 中按需读取：

| 技能 | 适用 | 说明 |
|---|---|---|
| `fvtt-onboarding` | 通用 | 统一入口：首问身份、`fvtt mode / onboard / launch / check`、独立 Chrome 与配置检查 |
| `fvtt-dm` | DM | 备团布场、Plutonium 导怪、遭遇预算、战斗代操、动作经济账本、移动/模板/AoE、ActiveEffect 与规则速查 |
| `fvtt-pl` | PL | 角色绑定与预烘焙能力画像、防超游读遮罩、回合监听提醒、战术参考与玩家确认后一键执行 |
| `fvtt-actor` | 通用 | 查改角色与内嵌物品（按 `mode` 自动执行 DM/PL 权限门禁）、离线裁切圆环头像、建卡与传图、离线人物卡汉化 |

---

## 常用命令速览

```powershell
# 入口与角色卡（通用）
fvtt mode                      # 查看或切换 DM / PL 模式
fvtt check                     # 只读环境与连接体检
fvtt actor list                # 查看可见角色列表
fvtt translate extract         # 离线导出角色卡待汉化文本

# DM 模式（示例）
fvtt-dm scene show --ascii     # 查看当前场景与 ASCII 格网图
fvtt-dm actors list            # 查看紧凑角色/怪物目录
fvtt-dm encounter budget       # 计算遭遇预算（2024 DMG）
fvtt-dm state --brief          # 查看当前战斗精简状态
fvtt-dm next-turn              # 推进到下一回合

# PL 模式（示例）
fvtt-pl bind --actor <角色名>  # 绑定出战角色并生成能力画像
fvtt-pl assist                 # 启动常驻回合监听与可折叠面板
fvtt-pl status --actions       # 查看自己的回合状态与可用动作
fvtt-pl recommend              # 生成当前回合参考建议
fvtt-pl report --file <日志>   # 生成轻量的本地场记流水
```

> 完整的命令与参数说明请分别查看各 Skill 的 `SKILL.md` 及 [PL-MODE.md](PL-MODE.md)。

---

## 安全边界与工作原则

- **不碰隐私与密码**：本包不含任何世界地址、账号、token ID 或对局记录；登录永远由你在独立调试 Chrome 窗口里自己完成。
- **不碰日常浏览器**：使用独立的 Chrome profile 与本地调试端口（默认 DM `9333` / PL `9334`）。
- **PL 严格防超游与作用域隔离**：`mode=pl` 时硬拦截所有 GM/副 DM 命令；强制使用非 GM 账号；自动过滤隐藏单位与非可见敌方的精确 HP/AC；仅允许在本人拥有（`isOwner`）角色卡上经预演确认后维护字段与从玩家可见 `Item` 合集导入物品（严禁改权限/系统元数据与非拥有卡）；默认不自动执行，执行也不自动过回合（`advance=false`）。
- **写前确认、不确定不重放**：写世界前先展示摘要并取得当次确认；遇到结果不确定的写入（`indeterminate`）禁止重放，先回读对账。
- **优先走引擎**：战斗尽量走 midi-qol 工作流、ActiveEffect 与模板；规则查询以数据/compendium/5E 不全书为准，不凭记忆编造规则或译名。

---

## 已知限制

- 引导脚本与 Chrome 启动目前仅在 **Windows** 上编写和实测，其它平台未验证。
- **PL 模式**：核心隔离、本人角色卡维护/合集导入、`bind`/`assist` 面板与离线回归已在非 GM 玩家窗口（`9334`）真机复核通过；战斗内 `recommend` → `execute --confirm` 实弹闭环待下次实战轮次收尾（见 [CHANGELOG.md](CHANGELOG.md)）。
- 模板/AoE 与部分反应弹窗在 PL 模式下仍需玩家手动操作；专注检定与复杂环境规则交由 Midi-QOL 或 DM 处理。
- 第三方模块/数据源（如 Plutonium、5E 不全书）请按各自许可独立安装，本包不附带它们的代码或数据。

---

## 文档导航

| 文档 | 内容 |
|---|---|
| [ONBOARDING.md](ONBOARDING.md) | 新用户图文引导与常见问题 |
| [PL-MODE.md](PL-MODE.md) | PL（玩家）模式完整说明、安全边界与命令 |
| [AGENT-SETUP.md](AGENT-SETUP.md) | 分发包与多 Agent 客户端接入指南 |
| [PHILOSOPHY.md](PHILOSOPHY.md) | 设计哲学：注意力解放，而非游戏导师 |
| [DEPENDENCIES.md](DEPENDENCIES.md) | 运行环境与可选组件（5E 不全书、Pillow 等） |
| [MAINTAINING.md](MAINTAINING.md) | 二次开发、构建、打包与发布流程 |
| [CHANGELOG.md](CHANGELOG.md) | 版本历史、当前进度与待办事项 |

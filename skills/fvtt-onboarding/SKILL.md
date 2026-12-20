---
name: fvtt-onboarding
description: FVTT Assistant 统一入口：每次会话首问 DM/PL 身份并切换模式，完成首次接入、专用调试 Chrome 启动、原生 CDP 只读体检，并路由至 fvtt-dm / fvtt-pl / fvtt-actor。
---

# FVTT Assistant · 统一入口与接入

> 所有能力已统一收口至零依赖 Node CLI：`fvtt` / `fvtt-dm` / `fvtt-pl`（参数细节一律用 `--help` 现场查询）。

## 1. 每次会话第一件事：确认身份

在调用任何 FVTT 工具前，先问用户：**「这次您是 DM（默认）还是 PL（玩家）？」**（每次新会话重问，不沿用上次答案）。
- **DM（默认）**：`fvtt mode dm` → 进入 `fvtt-dm`（备团/战斗/副 DM）或 `fvtt-actor`（角色卡域）。
- **PL（玩家）**：`fvtt mode pl` → 进入 `fvtt-pl`（玩家战斗辅助）或 `fvtt-actor`（改自己卡的叙事文本/做头像/汉化）。
- 查看当前生效模式：`fvtt mode show`。

## 2. 首次接入三步走（要网址 → 起专用 Chrome → 只读体检）

1. **一键引导**（检查本机环境 + 写 `.fvtt-assistant.json` + 起专用调试 Chrome + 体检）：
   ```powershell
   fvtt onboard --target-url "https://<host>:<port>/game"
   ```
   （包根兼容入口：`pwsh -File onboard.ps1` / `pwsh -File check.ps1`）
2. **仅启动专用调试 Chrome**：
   ```powershell
   fvtt launch              # 支持 --dry-run / --port / --chrome
   ```
3. **原生 CDP 只读体检**（不写世界、不改配置）：
   ```powershell
   fvtt check               # 支持 --local-only / --json / --config <path>
   ```

## 3. 安全红线

1. **绝不触碰用户日常浏览器**：`fvtt launch` 强制使用独立 profile（DM: `~/.fvtt-assistant/chrome-profile`；PL: `~/.fvtt-assistant/chrome-profile-pl`）并只监听 `127.0.0.1`。
2. **绝不索要/记录账号密码**：登录一律由用户在弹出的专用调试 Chrome 窗口内自行完成。
3. **模式硬隔离**：PL 模式下强制非 GM 账号、严禁自由 `debug-eval`、GM 命令全部硬拒 `PL_MODE_BLOCKED`。
4. **外部前置依赖说明**：连接体检、场景、Token、账本、移动、模板、Effect、监听、角色 CRUD/建卡/传图、Plutonium 导入、规则与汉化均已原生直连 CDP；当前仅战斗动作执行（`execute-turn`/`use-action`）仍依赖外部 `arcanedesk-cli`（详见仓库 `DEPENDENCIES.md`）。

## 4. 路由与深入参考

- 战斗/副 DM/备团布场/Plutonium/Effect → 读 `fvtt-dm`
- 玩家模式战斗监听/推荐/一键执行 → 读 `fvtt-pl`
- 角色卡查看与编辑/物品 CRUD/做头像/建卡/人物卡汉化（DM & PL 通用）→ 读 `fvtt-actor`
- 独立 Chrome 参数、配置字段、后台节流与排障细节 → 按需读 `references/arcanedesk-local.md`

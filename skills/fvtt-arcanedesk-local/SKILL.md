---
name: fvtt-arcanedesk-local
description: 用 ArcaneDesk CLI（arcanedesk-cli）连接并操作 Foundry VTT 的本机约定：独立调试 Chrome、配置文件、CDP/登录/诊断、debug-eval 门禁与安全规则。当用户要求连接 Foundry、起 FVTT 辅助、使用 arcanedesk-cli / arcane-fvtt 读写世界时使用；先读 arcane-cli-shared。核心规则：DM 与 PL 均通过独立调试 Chrome 窗口连接（绝不关闭或复用用户日常浏览器，PL 使用独立 chrome-profile-pl 供玩家直接登录游玩）；PL 模式下严禁自由 debug-eval 与越权读取/改数，见 fvtt-pl-mode。
---

# ArcaneDesk 连接约定（可迁移版）

> 新用户先读 `fvtt-onboarding`（要什么信息、怎么接入、怎么体检）。现成脚本在 `fvtt-onboarding\scripts\`：`fvtt-onboard.ps1`（一键引导）、`fvtt-launch-chrome.ps1`（起专用调试 Chrome）、`fvtt-check.ps1`（只读体检）。

本套装脚本不写死任何服务器地址/端口：连接参数来自项目根 `.fvtt-assistant.json`，或环境变量覆盖。字段见包根的 `config.example.json`。

## 会话启动先问身份（每次）

每次新会话开始、在调用任何 FVTT 工具前，先问用户：**「这次您是 DM（默认）还是 PL（玩家）？」**。未回答/默认 → DM；答 PL → 用 `fvtt-onboarding\scripts\fvtt-mode.ps1 -Mode pl` 记录（DM 用 `-Mode dm`；写入 `.fvtt-assistant.json` 的 `mode`）。每次启动都问，不沿用上次答案。`mode=pl` 与 GM/副 DM 脚本严格互斥（`deputy-common.ps1` 硬拒 `PL_MODE_BLOCKED`）；PL 模式下只允许运行 `fvtt-pl-mode` 的受控脚本，严禁自由 `debug-eval`。

## 前置

- Node.js + `arcanedesk-cli`（`@arcanedesk-cli/cli`，全局安装；`arcanedesk-cli --version` 能跑）。
- 相关上游 skill：`arcanedesk-cli`（入口概览）、`arcane-cli-shared`（公共安全/输出约定）、`arcane-cli-troubleshooting`（排障）。可用 `arcanedesk-cli skill pull --out <dir>` 拉取。
- 一个 Foundry VTT 世界（dnd5e 系统；本套装大量内容假定 dnd5e 5.x + midi-qol 13.x，见 `fvtt-deputy-dm`）。

## 独立调试 Chrome（硬规则）

> **PL（玩家）身份说明**：`.fvtt-assistant.json` 为 `"mode": "pl"` 时，`fvtt-launch-chrome.ps1` 会使用独立目录 `chrome-profile-pl` 为玩家起一个专用调试 Chrome 窗口，玩家直接在里面用**玩家（非 GM）账号**登录游玩即可（不要在日常浏览器重复登录同一账号，也不碰日常浏览器）。PL 模式强制非 GM 且严禁自由 `debug-eval`，见 `fvtt-pl-mode`。

1. **另起一个独立 Chrome 进程/窗口**：专用 `--user-data-dir` + `--remote-debugging-port`。
   不复用用户日常 Chrome，也不要关闭或重启它。
2. 登录由用户**自己**在这个窗口完成；不索要、不记录、不代填账号/密码/验证码/token，不读 `sessionStorage`。
3. 调试窗口关闭即断连；需要时用同一 profile 重新起（登录通常保留，以 `tabs`/`doctor` 实测为准）。

```powershell
$chrome  = 'C:\Program Files\Google\Chrome\Application\chrome.exe'   # 按本机安装位置改
$profile = "$env:USERPROFILE\.fvtt-assistant\chrome-profile"
Start-Process -FilePath $chrome -ArgumentList @(
  '--remote-debugging-port=9333', '--remote-debugging-address=127.0.0.1',
  "--user-data-dir=$profile", '--no-first-run', '--no-default-browser-check',
  '--new-window', 'http://<host>:<port>/game'
)
```

> 端口只需本机监听即可。若使用别的端口，在配置里改 `cdpPort`。
> 也可以直接用 `pwsh -File <skills>\fvtt-onboarding\scripts\fvtt-launch-chrome.ps1 -ConfigPath <配置>`（自动找 Chrome、读 `cdpPort`、跳过已占用端口；`-DryRun` 只打印计划）。

## 配置（项目根 `.fvtt-assistant.json`，不入库不分发）

```json
{
  "targetUrl": "http://<host>:<port>/game",
  "cdpPort": 9333,
  "profile": "foundry",
  "stateDir": ".fvtt-assistant/state",
  "ledgerDir": ".fvtt-assistant/battles"
}
```

- 环境变量覆盖：`FVTT_TARGET_URL`、`FVTT_CDP_PORT`、`FVTT_PROFILE`、`FVTT_ASSISTANT_CONFIG`（配置文件路径）。
- `stateDir`：临时脚本/收据/tag 表；`ledgerDir`：战斗账本镜像；均可写相对配置文件的路径。
- 本套装的所有 `.ps1` 通过 `fvtt-deputy-dm/scripts/deputy-common.ps1` 读取同一份配置（`Get-Fvtt*`/`$script:DeputyCommonCli`/`$script:DeputyTmp`）。
- 没有配置会直接报错提示，不会猜一个地址。

## 验证连接（只读）

```powershell
$c = @('--port', $cfg.cdpPort, '--profile', $cfg.profile, '--target-url', $cfg.targetUrl)
arcanedesk-cli --port 9333 tabs --profile foundry
arcanedesk-cli @c doctor
arcanedesk-cli @c wait-ready
```

- `tabs` 看 profile/page/trusted；`doctor` 看 ready / world / system / 当前用户是否 GM；`wait-ready` 等待游戏就绪。
- `LOGIN_REQUIRED` → 请用户在调试窗口登录后重试。`TARGET_UNAVAILABLE` → 用 `tabs` 选准 tab，或加 `--target-id`。

## 后台节流与 bring-front（实测 2026-12-19）

- 调试 Chrome 的 Foundry 标签页在后台时 `document.hidden=true`，Chrome 节流 `setTimeout`（实测 10ms→299ms，隐藏越久越粗）。midi-qol 工作流/轮询会因此慢十几倍，`MidiQOL.completeActivityUse` 的 90 秒 `maxWait` 都可能先到（目标被清空、不扣血）。
- 跑多步工作流（模板 AoE、use-action、move 等）前先：
  `arcanedesk-cli --port <cdpPort> --profile <profile> --target-url <targetUrl> bring-front`
  （返回 `{broughtToFront:true}`；内部 Page.bringToFront + Emulation.setFocusEmulationEnabled + Page.setWebLifecycleState）。
- 之后 `document.visibilityState === "visible"`、`hasFocus() === true`，实测 10ms timer→20ms，整条 Fireball 模板链 **5.4 秒**跑完。
- CLI 全局参数 `--foreground` 也会在命令前做同样的事（`execute-turn` 自动做）。`fvtt-deputy-template.ps1` 已自动调 bring-front。

## debug-eval（门禁）

- 需要 `ARCANE_FVTT_DEBUG_EVAL=1` 和 `ARCANE_FVTT_ORIGIN=<scheme://host:port>`（`deputy-common.ps1` 会按配置设置）。
- 脚本是 **async 函数体**：末尾 `return` JSON 可序列化值；**不要**再声明 `arg`（包装器已提供 `arg`，可直接赋值 `arg = {...}`）。
- `--script @file.js` 或内联字符串；`--arg '<json>'` 传参；`--timeout <ms>` 可加。
- 写入类脚本要求用户确认后再执行。

## 输出与安全（沿用 arcane-cli-shared）

- 成功 `{ok:true,data:…}`、失败 `{ok:false,error:{code,message,…}}`；`turn-context` / `battle-context` 是**裸对象**（无 ok/data 包装）。
- 大输出落文件（`--out` 或自己写 `.tmp`），stdout 只留摘要。
- 写操作前展示摘要并取得**当次**确认；`--yes` 参数不等于用户确认。
- 不确定的写入（indeterminate / RUNTIME_INTERRUPTED）**禁止重放**；先回读对账。
- 修改 Foundry flag 时用已注册 scope：`"world"`，或已启用的模块 id；随意自造 scope（如 `"my-skill"`）会抛 `Flag scope ... is not valid or not currently active`。

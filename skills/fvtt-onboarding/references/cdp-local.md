# 原生 CDP 连接与独立调试 Chrome 约定

> 新用户先读 `fvtt-onboarding/SKILL.md`（身份选择、首次接入与只读体检）。所有操作已统一收口至零运行时依赖 Node CLI：`fvtt` / `fvtt-dm` / `fvtt-pl`（参数细节一律用 `--help` 现场查询）。

本套件不写死任何服务器地址/端口：连接参数来自项目根 `.fvtt-assistant.json`，或环境变量覆盖。字段模板见包根 `config.example.json`。

## 1. 会话启动先问身份（每次）

每次新会话开始、在调用任何 FVTT 工具前，先问用户：**「这次您是 DM（默认）还是 PL（玩家）？」**。
- 未回答/默认 → DM：`fvtt mode dm`（写 `"mode": "gm"`，默认 CDP 端口 `9333`）
- 答 PL → 玩家：`fvtt mode pl`（写 `"mode": "pl"`，默认 CDP 端口 `9334`）
- 每次启动都问，不沿用上次答案。
- `mode=pl` 与 GM/副 DM 命令严格硬隔离（`PL_MODE_BLOCKED`）；PL 模式强制非 GM 账号（`PL_REQUIRES_NON_GM`），仅允许运行经审计的受控脚本，严禁暴露自由 `debug-eval`。
- 模式解析采用 **Fail-Closed**：配置文件或 `FVTT_MODE` 中出现未知模式字符串会直接抛 `CONFIG_INVALID_MODE`，绝不静默降级为 GM。

## 2. 前置要求（零外部 CLI 依赖）

- **Node.js 24.x**（内置 TypeScript 擦除、`fetch`、`WebSocket`，无需安装任何外部 CLI 或第三方运行时 npm 依赖）。
- **Google Chrome**（用于独立 `--user-data-dir` 调试窗口）。
- 一个 Foundry VTT 世界（dnd5e 系统；本套件基线为 Foundry `13.351` / dnd5e `5.3.3` / midi-qol `13.0.63`）。

## 3. 独立调试 Chrome（硬规则）

> **PL（玩家）身份说明**：`mode=pl` 时，`fvtt launch` 会使用独立目录 `chrome-profile-pl` 与默认端口 `9334` 拉起玩家专用调试 Chrome 窗口，玩家直接在里面用**非 GM 玩家账号**登录游玩即可（不要在日常浏览器重复登录同一账号，也不触碰日常浏览器）。

1. **另起独立 Chrome 进程/窗口**：专用 `--user-data-dir` + `--remote-debugging-port` + `--remote-debugging-address=127.0.0.1`。绝不复用、关闭或重启用户日常 Chrome。
2. 登录由用户**自己**在该窗口完成；绝不索要、记录、代填账号/密码/验证码/token，不读 `sessionStorage`。
3. 推荐直接运行 `fvtt launch`（支持 `--dry-run` / `--port` / `--chrome` / `--mode dm|pl`）；手动等价命令如下：

```powershell
$chrome  = 'C:\Program Files\Google\Chrome\Application\chrome.exe'   # 按本机安装位置改
$profile = "$env:USERPROFILE\.fvtt-assistant\chrome-profile"          # PL 模式为 chrome-profile-pl
Start-Process -FilePath $chrome -ArgumentList @(
  '--remote-debugging-port=9333', '--remote-debugging-address=127.0.0.1',
  "--user-data-dir=$profile", '--no-first-run', '--no-default-browser-check',
  '--new-window', 'http://<host>:<port>/game'
)
```

## 4. 配置（项目根 `.fvtt-assistant.json`，不入库不分发）

```json
{
  "mode": "gm",
  "engine": "native",
  "targetUrl": "http://<host>:<port>/game",
  "cdpPort": 9333,
  "dmCdpPort": 9333,
  "plCdpPort": 9334,
  "profile": "foundry",
  "stateDir": ".fvtt-assistant/state",
  "ledgerDir": ".fvtt-assistant/battles"
}
```

- 环境变量覆盖：`FVTT_MODE`、`FVTT_TARGET_URL`、`FVTT_CDP_PORT`、`FVTT_CDP_HOST`、`FVTT_PROFILE`、`FVTT_ASSISTANT_CONFIG`（配置文件路径）、`FVTT_CHROME`。
- `dmCdpPort` / `plCdpPort`（可选）：按身份分离调试端口；执行 `fvtt mode dm|pl` 时默认端口会在 `9333` ↔ `9334` 间自动切换，避免双窗口复用冲突。
- `stateDir`：临时收据/推荐票据/PL 辅助日志；`ledgerDir`：DM 本地战斗账本（GM 私有持久化，不写入玩家可见的 `Combat` flags）。
- 没有配置会直接报错提示，不会猜测地址，也不会越界读取无关目录的配置。

## 5. 原生 CDP 只读体检

```powershell
fvtt check                 # 完整体检（Node + 配置 + 原生 CDP + Foundry + 账号角色 + 模块）
fvtt check --local-only    # 仅检查本机环境与配置，不连 CDP
fvtt check --json          # 机器可读 JSON 输出
```

- `FOUNDRY_LOGIN_REQUIRED` → 调试窗口停在 `/join`，请用户在专用调试 Chrome 内自行登录后重试。
- `CDP_TARGET_NOT_FOUND` → 确认调试窗口已打开目标 `/game` 页面，或核对 `cdpPort` / `targetUrl`。

## 6. 后台标签页节流与 `bringToFront`

- 调试 Chrome 的 Foundry 标签页在后台时 `document.hidden=true`，Chrome 会节流 `setTimeout`，可能导致 Midi-QOL 工作流轮询变慢甚至超时。
- 原生战斗引擎（`cli/src/core/native-combat.ts`）与 `fvtt-dm template` / `fvtt-dm dialog click` / `fvtt-pl cast-prompt` 已在执行前自动调用 CDP `Page.bringToFront`，无需手工介入；若 Chrome 整体被最小化或完全遮挡且偶发延迟，只需切回调试窗口前台即可。

## 7. 输出与安全规约

- **写前确认、写后回读**：写操作前展示摘要并取得当次确认；写后回读对账，未回读不算完成。
- **三态执行语义与 `indeterminate`（exit 5）**：遇到 `indeterminate`（可能已产生部分副作用或卡在阻塞弹窗）**严禁自动重放**，必须先回读状态或处理弹窗后再决策。
- **Foundry Flag 作用域**：写 Foundry flag 时只能使用已注册 scope（`"world"` 或已启用的模块 id），自造 scope 会抛 `Flag scope ... is not valid or not currently active`。
- **防玩家侧信息泄漏**：DM 战斗账本仅保存在本地 `<ledgerDir>/<battleId>/ledger.json`（及 GM 浏览器内存），严禁写入全员同步的 `Combat.flags`。

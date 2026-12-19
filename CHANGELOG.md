# Changelog

本文件记录 FVTT Assistant 的**当前开发进度、已知问题、下一步待办与版本变更**，供每次新会话快速接手。

> 规范：详见 [MAINTAINING.md](MAINTAINING.md)「更新日志与会话交接规范」。每次功能提交或发布版本时，同步更新本文件的 `Unreleased` / 对应版本节。

## [Unreleased]（当前 HEAD：`81513a2`，基于 `v0.5.0`）

### 当前进度（已实现 + 真机实测通过）
测试环境：Foundry `13.351` / `dnd5e 5.3.3` / `MidiQOL 13.0.63` / `arcanedesk-cli 0.3.1` / Node.js `v24.19.0` / Windows PowerShell `7.7.1`，非 GM 玩家账号，双遭遇（`g97BL2F7Q5lJSd3L` & `pCKUiRtmQrVti9Az`）。

- **常态待机与自动启停监听（`fvtt-pl watch --standby`）**
  - 无战斗时挂单条 WebSocket 监听 `Hooks.on('createCombat'/'updateCombat')`；检测到新遭遇开启立即唤醒 `PL_BATTLE_STARTED` 并切入战斗监听。
  - 战斗结束（`PL_ENDED`）自动退出战斗监听并切回 `--standby` 待机。
- **DM 手动回退回合序（倒序）保护**
  - `watch.js` / `watch.ts` 新增 `lastRound` / `lastTurn` 游标（支持 `--last-round` / `--last-turn`）。
  - 仅在回合序**严格向前**越过 `skipTurnKey` 时才清除它；回退时不清除，防止回退后再前进造成重复触发。
  - 倒序回退时附加 `rewound=true prev=R<p>:i<pt>`（`BRIEF_DELTA` 同步标注 `turn_rewound`）。
- **t-1（`PL_ON_DECK`）预取与预判**
  - `PL_ON_DECK` 复用同一条 CDP WS 顺手输出 `PL PREFS` / `PL BRIEF` / `PL DIST` / `PL ACTIONS`（可用 `--no-status` 关闭）。
  - `PL_MY_TURN` 仅对比 `BRIEF_DELTA`：无实质变数直接复用 t-1 预判。
- **玩家行动偏好（`fvtt-pl prefs`）**
  - 支持 `show` / `set` / `reset`，保存于 `<stateDir>\pl\prefs.json`：`resource`（`conserve`/`balanced`/`burst`）、`priority`（`damage`/`heal_first`/`control`/`survive`）、`avoid-friendly-fire`、`action-panel`（**默认关闭 `false`**）、`notes`。
  - `status` / `PL_MY_TURN` / `PL_ON_DECK` 自动附带 `PL PREFS` 行。
- **防超游阵营分队与战术简报（`PL BRIEF` / `BRIEF_DELTA`）**
  - 基于 Foundry 公开阵营字段安全分队：`mine` → `token.disposition`（`1=friendly` / `-1=hostile`）→ `hasPlayerOwner` / `character` → `neutral`，避免误把无观测权限的队友当敌人。
  - 严禁泄露非 `observable` 单位的精确 HP/AC；仅统计队伍健康度、敌方存活/倒下/`bloodied` 与快照间变化（`newly_down`、`newly_defeated`、`newly_entered`、`hp`、`cond`）。
- **30s 桌面提醒卡与可配置快捷行动面板（`notify-win.ps1`）**
  - 默认停留时长由 `8s` 改为 **`30s`**（新增 `watch --popup-ms`），支持点击关闭与满 30s 自动关闭，提示音可完整播放。
  - 弹窗文案保持简洁（`快轮到你的回合了` / `到你的回合了！`）。
  - `notify-win.ps1` 支持 `-RecId` / `-OptionsJsonB64` / `-SelectionFile` 合并可点击按钮（默认关闭，随 `panel=on` 启用）；点击输出 `PL_PANEL_SELECT`，关闭/超时输出 `PL_PANEL_DISMISSED` / `PL_PANEL_TIMEOUT`（修复了 `ControlTemplate` 缺 `xmlns:x` 的 XAML 报错）。
- **PL 施法红线与 `fvtt-pl cast-prompt`**
  - 明确 PL 模式是副驾而非代打：凡涉及施法（即使经快捷指令/面板按钮），只弹出原生施法确认框，**不代放模板、不代掷骰子、不跳过确认**。
  - 新增封闭枚举经审计命令 `fvtt-pl cast-prompt --item <id|名>`（支持 `bringToFront()` 去重与聚焦）；真机验证可正常唤起 `Fireball` 原生确认框。
- **规范与测试**
  - `skills/fvtt-pl-mode/SKILL.md` 更新：表格置顶决策排版、深度动作经济思考（对齐 `fvtt-combat-pc` 核对环位/专注/超魔）、施法红线、t-1 预判、宿主子进程树回收兜底拉起 `notify-win.ps1`。
  - 离线自测：`tests/pl-mode-selftest/pl-cli.test.ts` **`53 passed, 0 failed`**（新增 C30~C33）；`tests/dm-session-selftest/run-tests.ps1` **`PASS`**。

### 已知问题 / 待改进
1. **宿主 Job Object 会回收 detached 弹窗子进程**：部分 Agent 宿主在 `fvtt-pl watch` 退出时会杀死进程树，导致 `notify.ts` 的 `detached` `powershell.exe` 来不及启动。当前 workaround 是在 `SKILL.md` 中约定收到 `PL_ON_DECK`/`PL_MY_TURN` 时由宿主以后台任务直接拉起 `notify-win.ps1`（待评估是否需要更通用的独立常驻方案）。
2. **`cast-prompt` 弹窗可能开在后台 Chrome 窗口**：已加 `bringToFront()` + `window.focus()` + 同名去重，但如果 Chrome 本身在系统后台，Windows 仍可能只闪烁任务栏而不强制抢焦点。
3. **Windows PowerShell 调 `fvtt-pl.cmd --json` 会被 `cmd.exe` 剥离双引号**：推荐 Windows 下始终使用 `--file <path>`。
4. **作者本机运行配置待整理**：`D:\DND\5E\.fvtt-assistant.json` 未显式设置 `"mode"`（玩家登录态下直接跑 `check.ps1` 会走 GM `doctor` 报错），且 `ledgerDir` 存在历史编码乱码（`"杩愮淮/battles"`）。
5. **文档与发版尚未对齐**：`README.md` 尚未同步 `81513a2` 新增的 `prefs` / `cast-prompt` / `--standby`；`manifest.json` 仍为 `0.5.0`。
6. **待补自动化测试**：`cast-prompt` 与 `notify-win.ps1` 交互按钮目前靠真机实测，尚未加入离线回归 harness；DM 侧 `fvtt-session.ps1` 仍待更多真机对局验证。

### 下一步待办
- [ ] 在 `README.md` / `PL-MODE.md` 同步 `prefs`、`cast-prompt`、`--standby`、`--popup-ms`、`--last-round/--last-turn` 命令说明。
- [ ] 决定下一版本号（如 `v0.5.1`）后按 `release.ps1` 流程发布并打包 `release\fvtt-assistant-v0.5.1.zip`。
- [ ] 可选：在 `PL ACTIONS` 里标注当前法术位已空的法术（避免 3 环已空时误推荐 `Fireball`/`Fly`/`Counterspell`）。

---

## [v0.5.0] - 2026-12-19（commit `3ba1719`）
- 新增零依赖 Node 24/TS 薄 CLI `fvtt-pl` / `fvtt`（直连 CDP、不暴露 `debug-eval`、`Hooks.on` 事件驱动监听、异步 WPF 提醒卡）。
- 保留兼容原有 `skills\fvtt-pl-mode\scripts\fvtt-pl-*.ps1` 脚本。
- 升级 `install.ps1` / `build.ps1` / `release.ps1` 与 `tests/pl-mode-selftest/pl-cli.test.ts`（43 项回归）。

## [v0.4.4] - 2026-12-19（commit `e87ce54`）
- 强化 PL 模式隔离、防越权/防超游与 `fvtt-session.ps1` / DM 离线回归。

## [v0.4.3] - 2026-12-19（commit `03c403a`）
- 发布维护更新（详见 `git show 03c403a`）。

## [v0.4.2] - 2026-12-19（commit `83b3f69`）
- 初始提交：14 个 `fvtt-*` 技能、PL 模式、离线测试与构建脚本。

# 维护与交接（GitHub 仓库版 · v1.0.0 起）

仓库：<https://github.com/Nicholasarc/FvttAssistant>（private）。本仓库自包含且**零外部 CLI / 零第三方 npm 依赖**：
- `cli/` 是统一的零 npm 运行时依赖 Node 24/TS CLI（覆盖入口连接、公用角色卡域、离线汉化、DM/副 DM 全流程、PL 防超游全流程与 100% 原生 CDP 战斗引擎）；
- `skills/` 仅保留 **4 个精简核心 Skill**（`fvtt-onboarding`、`fvtt-dm`、`fvtt-pl`、`fvtt-actor`）与按需 `references/`，**0 个遗留脚本**；
- `tests/` 包含完整的离线回归套件（`pl-cli.test.ts`、`dm-cli.test.ts`、`extended-cli.test.ts`、`native-combat.test.ts`、`assist.test.ts`、`session.test.cjs` + 语法、文档防腐与零遗留脚本守卫），通过根目录 `npm test` 一键执行。

用户怎么用看 `README.md` / `ONBOARDING.md` / `PL-MODE.md` / `DEPENDENCIES.md`；**设计远景与取舍边界看 [PHILOSOPHY.md](PHILOSOPHY.md)**。

---

## 1. 目录：谁是源，谁是产物

| 位置 | 角色 | 说明 |
|---|---|---|
| `cli\` | **统一 Node/TS CLI 源（唯一执行实现）** | 零第三方 npm 依赖、零外部 `arcanedesk-cli` 依赖（Node 24 原生 TS / `fetch` / `WebSocket`）。<br>- 入口：`bin\fvtt.ts`、`bin\fvtt-dm.ts`、`bin\fvtt-pl.ts`<br>- 核心：`src\core\*`（`cdp.ts` 原生 CDP、`config.ts`、`mode.ts`、`launch.ts`、`check.ts`、`onboard.ts`、`corpus.ts`、`combat-engine.ts`、`native-combat.ts`、`browser\*.js`、`notify.ts`）<br>- 公用角色卡：`src\actor\*`（DM/PL 共享 + `mode` 策略门禁，原生 `Actor.create`/`FilePicker.upload`/Item CRUD/`make-token`）<br>- 离线汉化：`src\translate\*`（纯 Node，硬锁 `class/subclass/race/background`）<br>- 模式命令：`src\dm\*`（20 个子命令含 `plutonium`）、`src\pl\*`（不暴露 `debug-eval`）<br>- 静态资产与可选 Pillow 辅助：`assets\*`、`src\helpers\*.py` |
| `skills\fvtt-*`（4 个） | **精简技能源（source of truth）** | `fvtt-onboarding`、`fvtt-dm`、`fvtt-pl`、`fvtt-actor`。只放触发边界、红线、工作流与 `--help` 索引，深度知识下沉至 `references/`；**禁止在 `skills/` 中新增脚本文件**（`run-tests.ps1` 会硬拦截）。 |
| `build.ps1` | 构建脚本 | `pwsh -File build.ps1`：校验 `manifest.json` 的 `skills` 与 `skills\fvtt-*` 一致、无 `cli\node_modules`，把包根文件 + `skills\` + `cli\` 打进 `release\fvtt-assistant-v<version>.zip`。`-CheckOnly` 只校验。 |
| `install.ps1` | 安装脚本 | 复制 `skills/fvtt-*` 到目标目录并配置全局垫片。<br>- 作者本机开发模式：`pwsh -File install.ps1 -SkillsDir D:\DND\5E\.agents\skills -LinkCli -CleanObsolete -SkipConfig`（全局垫片直指本仓库 `cli\bin\fvtt*.ts`，不产生重复 `fvtt-cli` 副本）<br>- 分发模式（不加 `-LinkCli`）：复制 `cli/` 到 `<SkillsDir>\..\fvtt-cli`。 |
| `release.ps1` | 发布脚本 | 一条命令完成：校验版本/README/tag → `tsc --noEmit` + 全套离线回归（含 `assist.test.ts`）→ `build.ps1` → `git commit`/tag/push → 自动通过 `gh release create` 发布 GitHub Release（提取 `CHANGELOG.md` 说明并上传 zip/tgz，`-SkipGhRelease` 可跳过）→ 若传 `-InstallSkillsDir` 或设置了 `FVTT_INSTALL_SKILLS_DIR` 则同步并校验哈希一致。 |
| `tests\` | **离线回归套件（canonical）** | `tests\pl-mode-selftest\pl-cli.test.ts`、`tests\pl-mode-selftest\assist.test.ts`、`tests\dm-cli-selftest\dm-cli.test.ts`、`tests\cli-extended-selftest\extended-cli.test.ts`、`tests\native-combat-selftest\native-combat.test.ts`、`tests\dm-session-selftest\session.test.cjs` + `run-tests.ps1`（PS1 AST / 浏览器 JS async / CLI 启动 / `skills/` 零旧脚本 / 文档防腐 / 术语表哈希一致守卫）。全部 100% 原生 CDP，不联网、不开浏览器、不写真实世界。 |
| `release\*.zip`、`.fvtt-assistant.json`、`.fvtt-assistant\` | 产物与运行状态 | **不入库**（`.gitignore`）；绝不提交真实服务器地址、凭据或对局记录。 |

---

## 2. 本机开发环境约定（作者机）

- **唯一源码库**：`D:\FvttAssistant`
- **全局 PATH 垫片**：`%APPDATA%\npm\fvtt.cmd`、`fvtt-dm.cmd`、`fvtt-pl.cmd` 已通过 `-LinkCli` 直接指向 `D:\FvttAssistant\cli\bin\fvtt*.ts`，改 `cli/` 立即生效，无重复副本漂移。
- **跑团工作区 Skill 目录**：`D:\DND\5E\.agents\skills\`（仅保留 4 个精简 `fvtt-*`；全局 `~/.claude/skills` 与 `~/.codex/skills` 不再放重复 `fvtt-*/arcane*` 副本）。
- **专用 Chrome Profile**：`C:\Users\nicho\.fvtt-assistant\chrome-profile`（DM）与 `chrome-profile-pl`（PL），清理时绝不触碰。

---

## 3. 测试 / 类型检查 / 构建命令

```powershell
# 一键全量离线回归 + 类型检查（全部应 exit 0）
npm run typecheck
npm test

# 或分别执行单项回归：
node tests\pl-mode-selftest\pl-cli.test.ts
node tests\pl-mode-selftest\assist.test.ts
node tests\dm-cli-selftest\dm-cli.test.ts
node tests\cli-extended-selftest\extended-cli.test.ts
node tests\native-combat-selftest\native-combat.test.ts
node tests\dm-session-selftest\session.test.cjs
pwsh -NoProfile -File tests\dm-session-selftest\run-tests.ps1
pwsh -NoProfile -File build.ps1 -CheckOnly

# 发布（本机若需自动同步本地 skills 目录，传 -InstallSkillsDir 或设环境变量 FVTT_INSTALL_SKILLS_DIR）
pwsh -NoProfile -File release.ps1 -DryRun
pwsh -NoProfile -File release.ps1 -InstallSkillsDir D:\DND\5E\.agents\skills -LinkCli
```

---

## 4. 关键架构红线（重构时不可破坏）

1. **严格模式隔离与防越权/防超游**：
   - `mode=pl` 时所有 GM/副 DM 命令与 GM 专属 `fvtt actor create / set-token` 硬拒 `PL_MODE_BLOCKED`。
   - `fvtt-pl` 强制非 GM 账号（`PL_REQUIRES_NON_GM`）、绝不暴露 `debug-eval`（`PL_DEBUG_EVAL_FORBIDDEN`）、读取过滤 `hidden=true` 且不泄非 `OBSERVER` 精确 HP/AC；本人拥有（`isOwner`）角色卡允许经预演确认后维护数值、准备法术与从玩家可见 Item 合集导入物品（硬拒 `ownership`/`permission`/`_id`/`folder`/`_stats` 等系统路径 `PL_FIELD_NOT_ALLOWED` 及非拥有卡 `PL_NOT_OWNER`）。
   - `fvtt-pl execute` 硬锁 `advance=false`、`indeterminate`（exit 5）严禁重放、同一推荐单次消费（`CONSUMED`）。
2. **公用 `fvtt actor` 策略门禁**：DM 与 PL 共用 `fvtt actor`，所有在线子命令先按 `cfg.mode` 过门禁，PL 路径全部复用经审计的 `cli/src/pl/actor.ts`；绝不绕过白名单直接放通。
3. **人物卡翻译红线**：`fvtt translate apply/compare` 永久锁定 `class / subclass / race / background`，绝不覆盖原卡。
4. **外部依赖与 IP 边界**：
   - `cli/package.json` 保持 `"dependencies": {}`，`build.ps1` 禁止打包 `node_modules` 或任何第三方外部依赖；
   - v1.0.0 起已彻底移除 `arcanedesk-cli`，全部战斗与世界交互均通过 `cli/src/core/cdp.ts` + `cli/src/core/native-combat.ts` 原生直连 Chrome CDP。

---

## 5. 更新日志与会话交接规范（强制）

为避免跨会话丢失上下文或重复踩坑，每次有实质改动（新功能、修复、真机实测结论）或准备发布时，按以下规范维护 [CHANGELOG.md](CHANGELOG.md)：

1. **新会话接手先读 `CHANGELOG.md` 的 `Unreleased`**：先看「当前进度」「已知问题」「下一步待办」，再决定怎么继续开发或测试。
2. **开发/实测结束时同步更新 `Unreleased`**：
   - **当前进度**：写清改了什么、哪些已通过离线测试、哪些已通过真机实测（写明 Foundry / dnd5e / MidiQOL 版本与具体测试范围）。
   - **已知问题 / 待改进**：如实记录未解决的 bug、平台坑（如宿主 Job Object、Windows `.cmd` 引号剥离）、能力边界，禁止把未测内容写成「已支持」。
   - **下一步待办**：用 `- [ ]` 列出明确的后续动作。
3. **发布版本时**：把 `Unreleased` 整理迁移为 `[v<version>] - YYYY-MM-DD`，重置空的 `Unreleased` 框架，再执行 `release.ps1`。

# 维护与交接（GitHub 仓库版 · v0.5.0 起）

仓库：<https://github.com/Nicholasarc/FvttAssistant>（private）。本仓库自包含：`cli/` 是统一的零依赖 Node 24/TS 薄 CLI（v0.5.0 先收敛 PL 侧 `fvtt-pl`，外部依赖 `arcanedesk-cli` 与 5E 不全书继续保持独立不随本包分发），`skills/` 是 14 个 `fvtt-*` 技能的源码（保留原有技能脚本），`build.ps1` 负责校验与打包，`tests/pl-mode-selftest/` 是 PL 模式的离线回归（含真实 CDP 协议级 CLI 回归与保留版 PS1 回归）。用户怎么用看 `README.md` / `ONBOARDING.md` / `PL-MODE.md`。

## 1. 目录：谁是源，谁是产物

| 位置 | 角色 | 说明 |
|---|---|---|
| `cli\`（v0.5.0+） | **统一 Node/TS 薄 CLI 源** | 零第三方依赖（Node 24 原生 TS / `fetch` / `WebSocket`）。`bin\fvtt.ts` / `bin\fvtt-dm.ts` / `bin\fvtt-pl.ts`、`src\core\*`（直连 CDP、配置、顶层 `fvtt mode` 交互/参数模式切换、外部 `arcanedesk-cli` 委托、异步 WPF 提醒卡）、`src\dm\*`（14 个 DM/副 DM 子命令，强制 `mode=gm` 与 GM 账号）、`src\pl\*`（`status`/`actor`/`cast-prompt`/`prefs`/`watch`/`recommend`/`execute`，不暴露 `debug-eval`）。`install.ps1` 同步至 `<SkillsDir>\..\fvtt-cli\` 并可选写入 `%APPDATA%\npm\fvtt*.cmd` 垫片。 |
| `skills\fvtt-*`（14 个） | **技能源（本仓库的 source of truth）** | 改 skill 内容只改这里。每个目录有 `SKILL.md`；`fvtt-pl-mode\scripts\fvtt-pl.mjs` 为免 PATH 兜底启动器，原有 `fvtt-pl-*.ps1` 与 `scripts\js\` 保留兼容。 |
| `build.ps1` | 构建脚本（仓库模式） | `pwsh -File build.ps1`：校验 `manifest.json` 的 `skills` 与 `skills\fvtt-*` 完全一致、每个 skill 有 `SKILL.md`、`cli\bin\fvtt-pl.ts` 存在；把包根文件 + `skills\` + `cli\` 打进 `release\fvtt-assistant-v<version>.zip`（顶层目录 `fvtt-assistant\`，不含 tests/release/.git/node_modules，绝不打包外部 `arcanedesk-cli` 或 5E 不全书）。`-CheckOnly` 只校验；`-SkipZip` 只校验不打包。 |
| `release.ps1` | **发布脚本（v0.5.0）** | 一条命令完成发布：校验版本/README/tag → 全套离线回归（`pl-cli.test.ts` + 保留版 PS1 回归 + DM 回归 + 语法检查）→ `build.ps1` → `git add`/commit `Release v<version>`/annotated tag → `git push` main+tag → `install.ps1` 更新 `D:\DND\5E\.agents\skills` 与 `D:\DND\5E\.agents\fvtt-cli` → 校验安装副本哈希。`-DryRun` 看计划；`-SkipTests` / `-NoPush` 用于本地调试；`-InstallSkillsDir` 可换运行环境。**这是更新 DND 目录 skill 与 CLI 的唯一时机。** |
| `README.md`、`ONBOARDING.md`、`PL-MODE.md`、`MAINTAINING.md`、`CHANGELOG.md`、`DEPENDENCIES.md`、`manifest.json`、`config.example.json`、`install.ps1`、`onboard.ps1`、`check.ps1`、`build.ps1` | 包根文档/入口 | 直接在这里改。 |
| `tests\pl-mode-selftest\` | **PL 模式离线回归（canonical）** | `run-tests.ps1` + `fake-cli.js/.ps1` + `fixture.json` + `ws\.fvtt-assistant.json`。不联网、不开浏览器、不写真实世界。 |
| `tests\dm-session-selftest\` | **DM 会话/战斗与语法离线回归** | `session.test.cjs`（Node 模拟 Foundry 测 `session.js` 与 `fvtt-battle-state.ps1` 测距）+ `run-tests.ps1`（全仓库 `.ps1` AST 语法检查 + PL JS async 语法检查 + mock CLI 测 `fvtt-session.ps1`/`fvtt-combat-runner.ps1`）。 |
| `release\fvtt-assistant-v<version>.zip` | 本地构建产物 | **不入库**（`.gitignore`）；需要分发包时跑 `build.ps1` 生成；也可用 GitHub Releases 附上。 |
| `.fvtt-assistant.json`、`.fvtt-assistant\`、`.tmp\`、`运维\battles\`、`<stateDir>\pl\` | 运行状态 | **不入库**、不放凭据/真实服务器地址/对局记录。 |

> **源与运行时是分开的，且更新只在发布时发生**：
> - 本仓库 `skills\` = 唯一开发源（git 跟踪）；改 skill 只改这里。
> - 运行 agent 时读的是**已安装副本**——作者本机为 `D:\DND\5E\.agents\skills\fvtt-*`（四个用户级目录的 junction 指向它；DSH 的 skill Base directory 也是这里，不是仓库）。
> - **skill 使用期间不复制任何东西**：agent 加载/执行 skill 时只是读这个已安装目录；不要在 skill 调用时跑 `install.ps1` 或往 `.agents` 写文件。
> - **新版本发布时（`release.ps1`）才更新安装副本**：`install.ps1` 整体替换同名 skill 目录（先删旧目录再复制，不会嵌套），`release.ps1` 随后校验安装副本与仓库 `skills\` 哈希一致。
> - 本机长期 clone 在 `D:\FvttAssistant`。**不要在仓库里提交**工作区的 `.fvtt-assistant.json`（含真实 targetUrl）、`.tmp`、回执/推荐状态或 `release\` 产物。
>
> `build.ps1` 同时兼容作者工作区的布局：若脚本位于 `<工作区>\dist\fvtt-assistant\` 且 `<工作区>\.agents\skills\fvtt-pl-mode\SKILL.md` 存在，则用工作区模式（源 = `.agents\skills`，镜像到 `dist\fvtt-assistant\skills\`，zip 生成到 `dist\`）。本仓库 clone 里没有 `.agents\skills`，自动走上面的仓库模式。

## 2. 构建 / 发布

```powershell
# 发布新版本（唯一会更新 DND 运行环境 skill 的命令；默认 InstallSkillsDir=D:\DND\5E\.agents\skills）
pwsh -NoProfile -File D:\FvttAssistant\release.ps1
pwsh -NoProfile -File D:\FvttAssistant\release.ps1 -DryRun            # 只打印计划/状态，不写
pwsh -NoProfile -File D:\FvttAssistant\release.ps1 -SkipTests -NoPush  # 本地发版/调试（仍然 build + install）
# 只做构建（不发布 / 不装）
pwsh -NoProfile -File build.ps1              # 校验 + 生成 release\fvtt-assistant-v<version>.zip
pwsh -NoProfile -File build.ps1 -CheckOnly   # 只校验，不写；exit 1 = manifest/skills 不一致
```
发布一个新版本的步骤：
1. 改好 `skills\` 与文档；改 `manifest.json` 的 `version`（必要时 `built`）；在 `README.md`「版本」里写 `v<version>` 记录（`release.ps1` 会检查 README 有该 tag 字符串、该 tag 尚未存在、当前在 main 分支）。
2. 若新增/改名 skill：同步 `manifest.json` 的 `skills` 列表、`README.md` 表格/数量、本文件中的计数；每个新 skill 必须有 `SKILL.md`。
3. 运行 `pwsh -File D:\FvttAssistant\release.ps1`。它会：跑 `tests\pl-mode-selftest\run-tests.ps1`（必须 36 passed）→ `build.ps1` 生成 `release\fvtt-assistant-v<version>.zip` → `git add -A` + commit `Release v<version>` + annotated tag `v<version>` → `git push origin main` 和 tag → `install.ps1` 把 skills 安装到 `D:\DND\5E\.agents\skills` → 校验哈希一致。
   - 若 push 失败：不会更新运行环境；修好网络后先推 main + tag，再手动跑 `pwsh -File install.ps1 -SkillsDir D:\DND\5E\.agents\skills -SkipConfig`。
   - 若 install/校验失败：发布已推送但运行环境不完整；修好后手动重跑 `install.ps1`。
4. （可选）要附 zip 时在 GitHub 建 Release 上传 `release\*.zip`；本仓库默认不把 zip 入库。
5. 只在发布时更新 `D:\DND\5E\.agents\skills`；平时 agent 使用 skill 时**不复制**，只读已安装副本。

技能保持可迁移：skill 正文不要写死世界地址、账号、token id、对局记录、截图路径；实测记录/战役细节不要进仓库（放作者本地 `运维\案例\` 或另设文档）。

## 3. 测试 / 验证入口

| 命令 | 作用 | 现状 |
|---|---|---|
| `node tests\pl-mode-selftest\pl-cli.test.ts` | PL 薄 CLI 端到端离线回归（真实 HTTP+WS Fake CDP 服务器 + `Hooks.on` 异步推送 + mock 外部 `arcanedesk-cli`） | v0.5.0：覆盖防超游、白名单、拒绝 `debug-eval`、WS 断连重连、推荐/执行状态机、脱敏回执 |
| `pwsh -NoProfile -File tests\pl-mode-selftest\run-tests.ps1` | PL 模式全量离线回归：先跑 `pl-cli.test.ts`，再跑保留版 Skill PS1 回归（含 `deputy-common.ps1` 与 `fvtt-mode.ps1`） | v0.5.0：CLI + 保留版 Skill 双轨全绿 |
| `node tests\dm-cli-selftest\dm-cli.test.ts` | DM 薄 CLI + 顶层 `fvtt mode` 端到端离线回归（Fake CDP HTTP+WS + mock `arcanedesk-cli` + mock 规则服务） | Unreleased：29 项全绿（覆盖 `mode`、GM 隔离、全部 14 个 `fvtt-dm` 子命令、单 WS 复用、Hooks 唤醒、Guard、`indeterminate` 禁重放），已接入 `release.ps1` |
| `node tests\dm-session-selftest\session.test.cjs` | DM 会话/观察器/Guard 与 `fvtt-battle-state.ps1` 测距的 Node 离线回归 | v0.4.4：覆盖 23 人 22/253 次测距、链接原卡 Start 与 `-RequireUnlinked`、链接原卡 `updateActor` 采样、飞行/高度/Dash Guard、0HP 玩家死亡豁免暂停、Audit/Watch/Collect/Stop/Finish/Reset |
| `pwsh -NoProfile -File tests\dm-session-selftest\run-tests.ps1` | 全仓库 `.ps1` AST 语法检查 + PL JS async 语法检查 + `fvtt-session.ps1` / `fvtt-combat-runner.ps1` mock CLI 回归 | v0.4.4：已接入 `release.ps1` 发布门禁 |
| `pwsh -NoProfile -File build.ps1 -CheckOnly` | manifest / skills 校验 | 应 exit 0 |

**没有自动测试的部分**（诚实记录）：GM/副 DM 的一堆脚本（`fvtt-combat-dm`、`fvtt-deputy-dm`、`fvtt-ledger`、`fvtt-effect`、`fvtt-encounter-design`、`fvtt-actor-create` 等）没有离线回归 harness，只有作者本地的历史实测记录；改共享底层（`deputy-common.ps1`、`fvtt-onboarding\scripts\fvtt-check.ps1` / `fvtt-onboard.ps1` / `fvtt-mode.ps1`）时至少跑上面的 PL harness（其中的 T28 会 dot-source `deputy-common.ps1`）。
**没有真实 Foundry 回归**：本机 9333 调试端口常常没开；不要为了测试自行启动 Chrome（PL 身份下明确禁止）。真实环境相关结论保留「未实测」标注。

## 4. 当前关键设计（优化时别无意改掉）

- **身份每次会话启动先问**：DM（默认）/ PL。`skills\fvtt-onboarding\scripts\fvtt-mode.ps1 -Mode dm|pl` 写 `.fvtt-assistant.json` 的 `mode`（dm→`gm`、pl→`pl`），保留其它字段；`onboard.ps1` 交互时也会先问。规则同时写在 `fvtt-onboarding/SKILL.md`、`fvtt-arcanedesk-local/SKILL.md`、`fvtt-pl-mode/SKILL.md`（作者工作区的 `AGENTS.md` 也有）——改措辞时同步。
- **严格模式隔离与防越权/防超游（v0.4.4 真机实测后加固）**：Foundry 客户端会把 `permission=0` 敌方完整数据与 `hidden=true` 棋子同步到浏览器内存，且允许玩家改自己卡的任意数值，因此绝不能只靠 Foundry 账号权限：
  - `mode=pl` 与 GM/副 DM 脚本硬互斥：`deputy-common.ps1` 在 `mode=pl` 时抛 `PL_MODE_BLOCKED`；`fvtt-pl-common.ps1` 要求 `mode=pl`；所有 PL 页面端 JS 强制拒绝 GM 账号（`PL_REQUIRES_NON_GM`）；`fvtt-check.ps1` PL 分支对 GM 账号判 FAIL。
  - 读取防超游：`status.js`/`live.js`/`watch.js`/`actor.js` 过滤 `hidden===true`，对 `!isOwner && permission < 2` 单位绝不返回精确 HP/AC，仅在 `displayBars=30/50` 时返回粗略百分比 `barPct`。
  - 写入白名单：`fvtt-pl-actor.ps1` 与 `actor.js` 双重限制写操作仅允许 16 个叙事/外貌文本字段及物品 `system.description.value`（`PL_FIELD_NOT_ALLOWED`），仍保留预演→确认→`-Apply`→回读→本地回执。
  - PL 浏览器与持续监听：`fvtt-launch-chrome.ps1` 支持为 PL 启动独立 `chrome-profile-pl` 调试窗口（不碰日常浏览器）；`fvtt-pl-watch.ps1` 支持 `-SkipTurnKey` 在给完推荐后即挂后台监听下一轮。
- **默认不自动执行**：`fvtt-pl-recommend.ps1` 只登记（`<stateDir>\pl\recommendations\r-*.json`）；`fvtt-pl-execute.ps1` 不带 `-Confirm` 只预检（exit 3）；用户说「执行 A」才 `-Confirm`；`execute-turn --no-gm`、`advance=false`，不自动过回合、不写账本。
- **执行状态机**：推荐 `status`：`issued → executing → executed | failed | indeterminate`；回合变 → `stale`；过期 → `expired`。`indeterminate/partial/超时` 必须停、**禁止重放**；同一推荐只能执行一次（`CONSUMED`）。
- **CLI 门禁事实（arcanedesk-cli 0.3.1，读源码核对）**：`--no-gm` 只被 `wait-ready`/`activity-ui-click`/`battle-context`/`turn-context`/`execute-turn`（及 generic 的 `world-info`/`scene-snapshot`/`combat-snapshot`/`next-turn`）接受；`debug-eval` 不强制 GM；`doctor`/`actor-*`/`use-action`/`apply-token-state` 等仍要求 GM，所以 PL 脚本改用 `debug-eval` + 上面几个 `--no-gm` 命令。`execute-turn` 返回状态只有 `completed`/`partial`/`indeterminate`/`rejected`；`advance:true` 才会调 `combat.nextTurn()`。
- **一键执行的边界**：只有 `execution=immediate` 且属于当前行动者的动作；模板/`wait-for-human`、移动、反应、传奇/巢穴动作不属于「可一键」，写为 `executable:false` 手动选项。这是 `execute-turn` 自动化的边界，不是权限设限。
- **PL 数据目录**：`<stateDir>\pl\recommendations\`、`<stateDir>\pl\receipts\`；`stateDir` 来自 `.fvtt-assistant.json`（缺省 `.fvtt-assistant/state`）。`FVTT_MODE`/`FVTT_CLI_EXE` 是测试/临时覆盖用。

## 5. 改动的常见坑

- 改完 `skills\` 要 `build.ps1` 才会出新 zip；仓库里没有第二份 dist 镜像需要同步。
- 新增/改名 skill：`manifest.json` 的 `skills`、`README.md` 表格与数量、本文件计数、每个 `SKILL.md` 存在——全部跟。
- PowerShell 数组：`$x = if (...) { @($single) } else { ... }` 会把单元素数组解包成标量（PL-01 踩过）——赋值写 `$x = @(if (...) { ... })`。
- `-Set` 从 `pwsh -File` 调用一次传一个字符串；多字段/复杂对象用 `-PatchFile`（JSON 原类型）；`-Set` 的值类型按当前字段类型推断（字符串保持字符串，数字/布尔解析，新字段尝试 JSON 否则字符串）。
- `fvtt-check.ps1` 的 `mode=pl` 分支不要调用 `doctor`/`actor-*`（CLI 要 GM）；只用 `world-info --no-gm` 与 `debug-eval` 只读探测。
- `debug-eval` 脚本是 async 函数体（`return` 返回数据），参数通过 `--arg` JSON（`Invoke-PlDebugEval` 传入）。
- 测试 harness 里 `fake-cli.js` 的 `makeItem`/`makeActor` 对象模型是手写的，只模拟了用到的 Foundry 面；真实环境结论不能只靠它。
- 运行测试会写 `tests\pl-mode-selftest\state.json`、`ws\.pl-state\` 等（已 `.gitignore`）；`ws\.fvtt-assistant.json` 保持 `mode=pl` 在库里。

## 6. 已知未验证 / 后续可优化

- 实时进度、已知问题与下一步待办统一维护在根目录 **[CHANGELOG.md](CHANGELOG.md)** 的 `Unreleased` 节（本节仅保留长期架构说明）。
- 长期事实：DM 侧 `fvtt-session.ps1` 的 `Start`/`Watch`/`Finish`/`Reset` 仍待更多真机对局验证；PL 薄 CLI 已在真实 Foundry `13.351` / `dnd5e 5.3.3` / `Midi-QOL 13.0.63` 上全链路实测。

## 7. 更新日志与会话交接规范（强制）

为避免跨会话丢失上下文或重复踩坑，每次有实质改动（新功能、修复、真机实测结论）或准备发布时，按以下规范维护 [CHANGELOG.md](CHANGELOG.md)：

1. **新会话接手先读 `CHANGELOG.md` 的 `Unreleased`**：先看「当前进度」「已知问题」「下一步待办」，再决定怎么继续开发或测试。
2. **开发/实测结束时同步更新 `Unreleased`**：
   - **当前进度**：写清改了什么、哪些已通过离线测试、哪些已通过真机实测（写明 Foundry / dnd5e / MidiQOL 版本与具体测试范围）。
   - **已知问题 / 待改进**：如实记录未解决的 bug、平台坑（如宿主 Job Object、Windows `.cmd` 引号剥离）、能力边界，禁止把未测内容写成「已支持」。
   - **下一步待办**：用 `- [ ]` 列出明确的后续动作。
3. **发布版本时**：把 `Unreleased` 整理迁移为 `[v<version>] - YYYY-MM-DD`，重置空的 `Unreleased` 框架，再执行 `release.ps1`。
- 无 CI（可加 GitHub Actions 跑 `build.ps1 -CheckOnly` + `tests\pl-mode-selftest\run-tests.ps1`）；GM/副 DM 侧缺自动回归。
- 下一步候选：把 `deputy-lib.js` 等纯逻辑也做 Node 离线测试；给 `fvtt-mode.ps1`/onboarding 加启动 smoke；`build.ps1` 自动更新 `manifest.built`；README 链接校验。
- 任何新实测/踩坑请写进对应 `SKILL.md` 的「未验证 / 边界」，或建 `docs/` 记录（不要把带真实世界信息的记录直接提交到公开仓库；本仓库当前为 private，但保持可脱敏的良好习惯）。

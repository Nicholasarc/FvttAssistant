# Changelog

本文件记录 FVTT Assistant 的**当前开发进度、已知问题、下一步待办与版本变更**，供每次新会话快速接手。

> 规范：详见 [MAINTAINING.md](MAINTAINING.md)「更新日志与会话交接规范」。每次功能提交或发布版本时，同步更新本文件的 `Unreleased` / 对应版本节。

## [Unreleased]

### 当前进度
- v1.2.0 已发布（完成工程评审全量缺陷整改、PL 自卡维护与可见 Item 合集导入放开、以及 `9334` 非 GM 玩家真机复核）。
- 跨平台与合规加固：修复 POSIX 下 `fvtt check` Pillow 探测多余引号误报并统一 `FVTT_PYTHON` / `python3` / `python` 解释器探测（[cli/src/core/python.ts](cli/src/core/python.ts)）；PL 状态文件与 DM 本地账本镜像改为同目录临时文件 + `renameSync` 原子写；补齐 MIT [LICENSE](LICENSE) 并纳入发版构建；清理文档中的个人本机绝对路径，更新 [PHILOSOPHY.md](PHILOSOPHY.md)（移除已否决的构筑辅助方向、补充权限与契约边界）。

### 已知问题 / 待改进
1. **PL 战斗内实弹复核待下次实战补测**：`9334` 独立非 GM 玩家窗口已完成 `fvtt check`、防超游脱敏、自卡编辑/合集导入、`bind` 画像与 `assist` 面板真机验证；待玩家棋子入战并轮到回合时补跑一次 `recommend` → `execute --confirm` 实弹闭环。
2. **宿主 Job Object 会回收 detached 子进程**：部分 Agent 宿主在终端退出时会杀死进程树，导致 `notify.ts` 的 `detached` 弹窗或非后台常驻拉起的调试 Chrome 被回收。
3. **`cast-prompt` 弹窗可能开在后台 Chrome 窗口**：已加 `bringToFront()` + `window.focus()` + 同名去重，但如果 Chrome 本身在系统后台，Windows 仍可能只闪烁任务栏而不强制抢焦点。
4. **Windows PowerShell 调 `fvtt*.cmd --json` 会被 `cmd.exe` 剥离双引号**：推荐 Windows 下始终使用 `--file <path>`。
5. **待补自动化测试**：`cast-prompt` 与 `notify-win.ps1` 交互按钮目前靠真机实测，尚未加入离线回归 harness。

### 下一步待办
- [ ] 待非 GM 玩家棋子入战轮到回合时，在 `9334` 窗口补跑一次 `fvtt-pl status --actions` → `recommend` → `execute --confirm` 实弹复核。

---

## [v1.2.0] - 2026-12-20

### 核心变更（工程质量全面加固 + PL 自卡自动化维护与合集导入 + 非 HTTPS `assist` 线上 Bug 修复）
1. **PL 模式本人角色卡编辑与合集导入放开（对齐 [PHILOSOPHY.md](PHILOSOPHY.md)）**：
   - 保持防超游读遮罩、非 GM 账号校验、`debug-eval` 禁用、`fvtt-dm` 与世界级 `create`/`set-token` 隔离不变；
   - 放开玩家对自己拥有（`isOwner`）角色卡的数值/法术位/法术准备编辑（[cli/src/pl/guards.ts](cli/src/pl/guards.ts)、[cli/src/pl/actor.ts](cli/src/pl/actor.ts)、[cli/src/pl/browser/actor.js](cli/src/pl/browser/actor.js)）与完整内嵌物品 CRUD（`fvtt actor item packs/list/show/backup/copy/create/update/delete`，仅允许玩家可见 `Item` 合集，硬拒隐藏合集、非 Item 合集、非拥有卡及 `ownership`/`permission`/`_id`/`folder`/`_stats`/`__proto__` 等受保护路径，默认预演 DIFF、删前自动备份并落回执）。
2. **修复运行时 Bug & 补齐 `tsc --noEmit` 静态类型检查门禁**：
   - 修复 [cli/src/dm/watch.ts](cli/src/dm/watch.ts) 3 处 `sendDesktopPopup` 漏传 `kind`/`tag` 导致的 `--popup` 静默崩溃，并在 [cli/src/core/notify.ts](cli/src/core/notify.ts) 增加防御兜底；补齐 [cli/src/dm/snippets.ts](cli/src/dm/snippets.ts) `DmSnippetName` 遗漏的 `'dialog'`；
   - 修复非 HTTPS（如局域网/IP `http://<ip>:30000`）环境下 [cli/src/pl/browser/assist.js](cli/src/pl/browser/assist.js) 调用 `crypto.randomUUID()` 抛 `TypeError` 被误报为 `gap: connection` 的真机 Bug（降级 `crypto.getRandomValues`，并将 `TypeError/ReferenceError/SyntaxError` 加入 `FATAL_ASSIST_ERROR_RE`）；
   - 抽离单源法术准备规则 [cli/src/core/browser/spell-rules.js](cli/src/core/browser/spell-rules.js)，修复 `assist.js` 对 dnd5e 5.x 数值枚举 `system.prepared === 0` 误判为可用的 Bug，并移除硬编码职业特性正则改为通用有限次数资源展示；
   - 保持发布包 `"dependencies": {}` 与 `cli/` 零 `node_modules`，在根目录接入 `npm run typecheck`、`npm test`（[cli/scripts/run-tests.mjs](cli/scripts/run-tests.mjs) 自动发现全套测试含 `assist.test.ts` 与 `dist/` 冒烟）和 GitHub Actions CI（[.github/workflows/ci.yml](.github/workflows/ci.yml)）。
3. **安全边界与配置加固**：
   - [cli/src/core/config.ts](cli/src/core/config.ts) 抽离 Fail-Closed `parseFvttMode`（未知 mode 直接抛 `CONFIG_INVALID_MODE` 严禁降级为 `gm`）；支持 `dmCdpPort` / `plCdpPort` 及 `fvtt mode dm|pl` 自动联动切换默认端口 `9333` ↔ `9334`；收敛 `findConfigPath` 不再向 `THIS_DIR` 越界回退；
   - [cli/src/dm/browser/deputy-lib.js](cli/src/dm/browser/deputy-lib.js) 停止向全员广播的 `Combat.flags.world.deputyLedger` 写入 DM 账本，改由本地 `<ledgerDir>/<battleId>/ledger.json` 作为唯一持久化真相（`ledger journal` 显式设 `ownership: { default: 0 }`）；[cli/src/dm/browser/runner-helpers.js](cli/src/dm/browser/runner-helpers.js) `disengage` 对隐藏棋子仅密语 GM。
4. **消除双写、全面清理过期文档与发版流水线加固**：
   - 新增单源 [cli/src/core/version.ts](cli/src/core/version.ts)；`build.ps1` 与 `run-tests.ps1` 增加 `glossary.json` 哈希一致与 21 份文档废弃词防腐守卫；
   - 以 [skills/fvtt-onboarding/references/cdp-local.md](skills/fvtt-onboarding/references/cdp-local.md) 替换过期的 `arcanedesk-local.md`，同步清理 [ONBOARDING.md](ONBOARDING.md)、[PL-MODE.md](PL-MODE.md)、[DEPENDENCIES.md](DEPENDENCIES.md)、[AGENT-SETUP.md](AGENT-SETUP.md)、[MAINTAINING.md](MAINTAINING.md) 及 `skills/*/references/`；
   - [cli/scripts/emit-dist.mjs](cli/scripts/emit-dist.mjs) 升级为词法感知重写器；[install.ps1](install.ps1) + [cli/src/core/onboard.ts](cli/src/core/onboard.ts) 通过 `.install-meta.json` 解除目录名假设；[release.ps1](release.ps1) 解耦个人路径为可选 `-InstallSkillsDir` / `FVTT_INSTALL_SKILLS_DIR` 并默认拦截未跟踪文件。
5. **真机实测（`127.0.0.1:9334`，Foundry `13.351` / dnd5e `5.3.3` / MidiQOL `13.0.63`）**：
   - 非 GM 账号 `Player2` / `TESTER`（5 级龙脉术士）全流程实测通过：`fvtt check`（0 WARN/FAIL）、防超游 7 棋子 `hp=hidden ac=hidden`、纯 PL 模式清临时 HP/复位法术位/准备已有 6 法术/从 `dnd5e.spells24` 导入 9 个 2024 龙脉法术、`bind refresh` 23 法术画像、`assist` 非 HTTPS 页内面板零断线缺口。

---

## [v1.1.1] - 2026-12-20

### 核心变更（设计哲学锚定 + PL `bind` 2024 官方动作经济分类与无环位法术过滤）
- **新增 [PHILOSOPHY.md](PHILOSOPHY.md)**：明确本项目核心远景为「注意力解放，而非游戏导师」，并在 [README.md](README.md)、[MAINTAINING.md](MAINTAINING.md)、[PL-MODE.md](PL-MODE.md) 建立引用入口（拒绝竞技化 KPI 统计、标准化战斗评分与重型表单化复盘）。
- **PL `bind` 画像按 D&D 2024 官方分类重构（[cli/src/pl/browser/assist.js](cli/src/pl/browser/assist.js)、[cli/src/pl/assist.ts](cli/src/pl/assist.ts)）**：
  - 拆分为 **`攻击`（武器） / `动作`（非武器非法术） / `附赠动作` / `反应` / `特殊/免费` / `魔法/法术`（按环位分组 + `[附]`/`[反]`/`[特]`/`[专]` 角标）**，保持向后兼容旧 `.profile.json`；
  - 自动过滤超出当前最高可用法术位/契约位等级的非天生（`innate`）/非随意（`atwill`）法术，并确保被过滤法术不残留进 `专注项`；
  - 同步在 [tests/pl-mode-selftest/assist.test.ts](tests/pl-mode-selftest/assist.test.ts) 补齐断言并通过真实角色（凯兰·隙光，Paladin 6）线上 `bind refresh` 验证。
- **Skill 约定**：[skills/fvtt-pl/SKILL.md](skills/fvtt-pl/SKILL.md) 补充「画像作目录而非封条」原则——常规回合优先看画像，细节不清时按需查单条物品/法术。

---

## [v1.1.0] - 2026-12-20

### 核心变更（PL 玩家战斗辅助增强：角色绑定、预烘焙能力画像、持续监听与战后复盘）
- **新增 `fvtt-pl bind` / `assist` / `report`（[cli/src/pl/assist.ts](cli/src/pl/assist.ts)、[cli/src/pl/browser/assist.js](cli/src/pl/browser/assist.js)）**：
  - `fvtt-pl bind --actor <nameOrId> [--companion ...]` 按 `(origin, world, user)` 隔离持久化出战角色名单（严格参数校验、`list` / `clear` / `refresh` / `playbook`），仅影响 `assist`；
  - **预烘焙能力画像（`<key>.profile.json`）**：`bind` 时自动提取职业/等级、法术位/契约位、带次数资源与恢复周期、Action/Bonus/Reaction 动作经济（兼容 dnd5e 5.x `system.activities`）、专注项与确定性指纹；支持 `bind playbook` 维护可复用策略备注（`refresh` 保留备注），升级/换法术后 `bind list` 自动提醒 `PL_PROFILE_STALE`；
  - `fvtt-pl assist` 提供持续战斗监听、页内可折叠状态面板（纯 `textContent`）、`epoch/seq/ack` 增量队列、20s `lease` 自动清理、断线重连退避（15 次）、跳过 `defeated` 单位的 `on_deck` 预备提醒及桌面弹窗；
  - `fvtt-pl report --file <events.jsonl>` 输出保守诚实的本地复盘报告（不推算未核实的命中率/伤害归属/行动效率，损坏行容错记入 `gap: corrupt_line`）；
  - 新增离线单元测试 [tests/pl-mode-selftest/assist.test.ts](tests/pl-mode-selftest/assist.test.ts)。
- **多角色 `watch` 过滤与友方识别修正**：
  - [cli/src/pl/watch.ts](cli/src/pl/watch.ts) & [cli/src/pl/browser/watch.js](cli/src/pl/browser/watch.js)：新增 `--token <id[,id...]>` / `--actor <id[,id...]>` 过滤，多角色玩家可精准监听指定角色；
  - [cli/src/pl/brief.ts](cli/src/pl/brief.ts)：`classifySide` 优先判断 `hasPlayerOwner` / `isCharacter` / `observable`，避免误将 `disposition=-1` 的友方角色归类为敌方。
- **文档与规范**：同步更新 [PL-MODE.md](PL-MODE.md)、[skills/fvtt-pl/SKILL.md](skills/fvtt-pl/SKILL.md)、[README.md](README.md)，并将 `/feedback/` 加入 `.gitignore`。

---

## [v1.0.2] - 2026-12-20

### 核心变更（补齐 AI 副 DM 回合执行原则与规则核对清单；零 CLI 改动、不引入规则状态机）
- [skills/fvtt-dm/SKILL.md](skills/fvtt-dm/SKILL.md)：新增「2. 回合执行与决策原则」——逐回合决策、默认「观察 → 权衡 → 执行 → 核对」循环、`fvtt-dm run` 批处理边界（同单位/同回合/无分支）、动作前规则速记（含单回合施法限制 2024/2014、严禁同回合双环位施法、专注交由 Midi-QOL）、执行后对账与真相源、开战前 `session audit` / 轮外 `watch` / 快速布场边界。
- 新增 [skills/fvtt-dm/references/combat-rules-checklist.md](skills/fvtt-dm/references/combat-rules-checklist.md)：收录 CLI 未硬拦与易错边界（动作经济与单回合施法限制、附赠动作来源与多段攻击记账、反应防重扣、专注与状态/ActiveEffect 区别、借机与未接管环境项、`next-turn --expect-token/--expect-round` 防误推、Linked/Unlinked 边界、0 HP 与收尾边界、执行后异常与 `indeterminate` 禁重放）。
- [skills/fvtt-dm/references/combat-pc.md](skills/fvtt-dm/references/combat-pc.md)：补充单回合施法限制并统一专注交由 Midi-QOL 自动处理。

---

## [v1.0.1] - 2026-12-20

### 核心变更（朋友一键分发包 + 实战打磨与 Midi-QOL / DAE 自动化收束；全量 125 项离线回归 + 语法与构建门禁全绿）
- **朋友小范围测试 / AI Agent 一键分发包**：
  - 新增根目录 [package.json](package.json) 与零依赖纯 Node 24 JS 发射器 [cli/scripts/emit-dist.mjs](cli/scripts/emit-dist.mjs)（`prepack` 时将 `cli/` 转为纯 ESM JS `dist/`，零第三方构建/运行依赖、零安装生命周期脚本警告）。
  - [build.ps1](build.ps1) 自动同步校验 `manifest.json` / `package.json` / `cli/package.json` 版本号并同步生成 `release\fvtt-assistant-<version>.tgz` 与朋友精简包 `release\fvtt-assistant-friend-v<version>.zip`。
  - [cli/src/core/onboard.ts](cli/src/core/onboard.ts) 新增 `--agent <auto|agents|claude|codex|cursor|antigravity>` 技能目录预设，且 `--mode pl` 默认端口自动设为 `9334`；新增 [AGENT-SETUP.md](AGENT-SETUP.md)。
- **PL / DM 反应与豁免弹窗分工（所有战术决策留给 AI，自动化收束到 Midi-QOL / DAE）**：
  - [cli/src/core/browser/combat-lib.js](cli/src/core/browser/combat-lib.js) 与 [cli/src/core/browser/execute-action.js](cli/src/core/browser/execute-action.js)：区分带倒计时的 Midi-QOL 反应/豁免窗与配置弹窗——PL 模式等待玩家自行在画面点击或倒计时结束（不再 1.5s 误早退），DM 模式 450ms 快速回传弹窗正文、选项与按钮清单；不再强设对侧 `advantage/disadvantage=false`，交由 Midi-QOL / DAE 自然抵销。
  - 新增仅 DM 可用的薄弹窗原语 [cli/src/dm/dialog.ts](cli/src/dm/dialog.ts) / [cli/src/dm/browser/dialog.js](cli/src/dm/browser/dialog.js)（`fvtt-dm dialog list` / `click --button ... [--option ...]`），零内置决策状态机。
- **战斗输出、批处理与紧凑侦查修复**：
  - `execute-action.js` / `combat-engine.ts` / `native-combat.ts` 结构化回传 `attack`（`d20`/`total`/`mode`/`isHit`/`isCritical`/`isFumble`）、`hitTargets`、`failedSaves`（修复非豁免动作幽灵 `failedSaves`）、`savedTargets`、`dialogs` 与 `DamageRoll.isCritical`；`combat-lib.js` / `turn-context.js` 补读 `item.system.uses`。
  - [cli/src/dm/action.ts](cli/src/dm/action.ts) / [cli/src/dm/template.ts](cli/src/dm/template.ts) / [cli/src/dm/ledger-mirror.ts](cli/src/dm/ledger-mirror.ts)：`USE` 行直接回显命中/优劣势/重击与槽位变化、未命中不误显伤害、重击标记不一致时告警 `WARN CRIT_DAMAGE_FLAG_FALSE`；默认仅打印单行当前行动者账本余量（完整表用 `--full-ledger`）。
  - [cli/src/dm/runner.ts](cli/src/dm/runner.ts) / [cli/src/dm/browser/runner-helpers.js](cli/src/dm/browser/runner-helpers.js)：`--help` 与校验报错补齐 `plan.json` schema 示例；修复多连击吞攻击日志 Bug；自动同步 0HP NPC `DEFEAT-SYNC`；`indeterminate` 统一返回退出码 `5` 并输出阻塞弹窗。
  - [cli/src/dm/state.ts](cli/src/dm/state.ts) / [cli/src/dm/browser/state.js](cli/src/dm/browser/state.js)：新增单 WS `fvtt-dm state --brief`（按先攻排序带 `*`、`(col,row)`、`init`、ActiveEffects、`itemUses`、经济余量与最近 3 条有效掷骰）。
  - 新增内置 DAE 模板 [cli/assets/effect-templates/disadvantage-attack-1attack.json](cli/assets/effect-templates/disadvantage-attack-1attack.json)；更新 [skills/fvtt-dm/SKILL.md](skills/fvtt-dm/SKILL.md) 授权分级与 Midi-QOL 收束原则，清理 [skills/fvtt-dm/references/combat-pc.md](skills/fvtt-dm/references/combat-pc.md) 旧 `.ps1` 残留。
- **离线回归**：`native-combat` **18/18**、`dm-cli` **38/38**、`pl-cli` **53/53**、`extended-cli` **16/16**（合计 **125 passed, 0 failed**）+ `session.test.cjs` + `run-tests.ps1` + `build.ps1 -CheckOnly` 全绿。

---

## [v1.0.0] - 2026-12-20

### 核心变更（第二阶段 Step 2.1 ~ 2.5 全完成：原生战斗引擎替换、彻底脱离 `arcanedesk-cli`；全量 119 项离线原生回归 + 真实 Foundry 13.351 / dnd5e 5.3.3 / Midi-QOL 13.0.63 / Plutonium 2.18.3.v13 / Babele 2.9.1 实机验收通过）
- **原生战斗引擎（[cli/src/core/native-combat.ts](cli/src/core/native-combat.ts) + `cli/src/core/browser/*.js`）**：
  - 统一经 [cli/src/core/combat-engine.ts](cli/src/core/combat-engine.ts) 的 `getCombatEngine(cfg)` 调用，支持复用调用方已打开的单条 `CdpSession` WebSocket，全部 8 个 DM/PL 战斗调用方（`dm/{action,actions,runner,state,template}.ts`、`pl/{execute,recommend,state}.ts`）已切至原生引擎。
  - 原生实现 `nextDmTurn`（`game.combat.nextTurn()`）、`getTurnContext`、`getBattleContext`、`getTokenActions`、`useDmAction`、`executeDmTurn`、`executePlTurn`，并新增独立推回合子命令 `fvtt-dm next-turn`（别名 `next`；单 WS 复用 + 前置 Guard 防弹窗/0HP 误推 + `--expect-token`/`--expect-round`/`--expect-turn`/`--dry-run`/`--json`）；从 `game.combat` + `actor.items` + `item.system.activities` 生成确定性 `act:<itemId>:<activityId>`、标准化 `inputContract` 与 DC/伤害摘要，自动跳过未准备法术与 `automationOnly` 活动。
  - **PL 源头物理隔离与空法术位标注**：PL 路径在浏览器端直接过滤 `hidden=true` 与非 `isOwner` 棋子，绝不序列化敌方明细、硬锁 `advance=false` 与非 GM 校验；在 `PL ACTIONS` 中对法术位已空的法术标注 `[无可用环位]` / `slots=EMPTY` 并从 `availableActionIds` 排除。
- **真实 Foundry 13.351 实机验收中发现并修复的 3 项关键兼容性**：
  1. **Foundry v13 选目标 API 变更**：Foundry 13.351 已移除 `game.user.updateTokenTargets`，改为原生 `Token#setTarget(true, { user, releaseOthers, groupSelection })` + `game.user.targets.clear()` + `broadcastActivity`（保留旧 API 兜底）；修复后 `Magic Missile`、`Fire Bolt`、`Javelin`、`Handaxe`、`Ray of Frost` 全部准确命中扣血并回传 `tokenDiffs`（含 `+[bloodied]`）与 `slotDiffs`。
  2. **dnd5e 5.3.3 武器伤害去重**：live `activity.damage.parts` 已内嵌 `{ base: true, locked: true }`，`combat-lib.js` 去重后避免武器摘要重复拼接基础伤害。
  3. **Foundry v13 / Babele 中文弹窗检测与 `attackMode` 支持**：`findBlockingDialogs` 覆盖 `<dialog>` 元素、`*Dialog` 构造器（如 `AttackRollConfigurationDialog`）与中文 Babele 标题（`攻击检定`/`伤害检定` 等），实测投掷武器未指定模式时 **1.9s** 快速返回 `RESOLVE_DIALOG`（`exit 5`，`indeterminate`）而非 120s 超时；新增可选 `input.attackMode`（`oneHanded` / `twoHanded` / `thrown`）经作用域隔离的 `dnd5e.preRollAttack` 钩子自动执行投掷攻击；同时修复 [cli/src/dm/action.ts](cli/src/dm/action.ts) `unsupported` 合约优先于 `wait-for-human` 的拒绝提示顺序。
- **彻底拔掉 `arcanedesk-cli` 依赖（Step 2.5）**：
  - 删除 `cli/src/core/arcanedesk.ts`、`tests/dm-cli-selftest/mock-arcanedesk.mjs`、`tests/pl-mode-selftest/fake-cli.js`；[cli/src/core/config.ts](cli/src/core/config.ts) 与 [cli/src/core/check.ts](cli/src/core/check.ts) 移除 `cliExe` 外部依赖检查，配置仅接受原生引擎；同步更新 `manifest.json`（`1.0.0`）、`cli/package.json`（`1.0.0`）、`DEPENDENCIES.md`、`README.md`、`MAINTAINING.md`、`skills/fvtt-onboarding/SKILL.md`、`release.ps1`。
- **真实 Foundry 实机验收范围（`Foundry 13.351` / `dnd5e 5.3.3` / `MidiQOL 13.0.63` / `DAE 13.0.28` / `Plutonium 2.18.3.v13` / `Babele 2.9.1`，`FVTT_CLI_EXE=__MUST_NOT_BE_CALLED__` 全程零外部 CLI）**：
  - `fvtt check`（0 WARN，全绿）、`fvtt-dm session audit/start/finish`、`fvtt-dm state --list-actions`、`fvtt-dm actions --all`（含空 3 环 `[无可用环位]` 标注与 `NO_SPELL_SLOT` 拦截）；
  - `fvtt-dm action`：`Fireball` 模板拦截（exit 3）、`Mage Hand` 召唤拦截（exit 3）、`Bite` 优势攻击、`Magic Missile` 2 环升环（`恐狼 hp 22->20` + `spell2 3->2`）、`Fire Bolt` 优势命中（`恐狼 hp 20->11 +[bloodied]`）、`Javelin` 弹窗 1.9s 快速 `RESOLVE_DIALOG`（exit 5）；
  - `fvtt-dm run`：2 回合批处理（`雷恩` 移动+投掷 `Javelin` 暴击 + `nextTurn` → `熊人` 移动+投掷 `Handaxe` 击倒 0HP + `nextTurn`，全程 **2.24s**）与 `伊芙` `Ray of Frost` + 0HP NPC 自动 `SKIP` 推进至 R2；
  - `fvtt-dm template --dry-run`、`fvtt-dm plutonium candidates / statblock / import --dry-run`（命中 `flags.plutonium` source+hash 去重）；
  - `fvtt actor create --apply`（含 `requestId` 幂等防重）+ `fvtt actor set-token`（原生 `FilePicker.upload` 上传 PNG 并回读一致）；测后已完整清理临时战斗与测试 Actor 并恢复场景角色状态。
- **全量离线原生回归（100% 跑在原生 CDP 引擎，零外部 CLI）**：
  - `tests/native-combat-selftest/native-combat.test.ts`：**17 passed, 0 failed**
  - `tests/pl-mode-selftest/pl-cli.test.ts`：**53 passed, 0 failed**
  - `tests/dm-cli-selftest/dm-cli.test.ts`：**34 passed, 0 failed**
  - `tests/cli-extended-selftest/extended-cli.test.ts`：**16 passed, 0 failed**
  - `tests/dm-session-selftest/session.test.cjs`：**PASS**；浏览器 JS async / PS1 AST / `manifest.json` / `skills/` 零旧脚本守卫全部通过。

---

## [v0.7.0] - 2026-12-20

### 核心变更（全量 CLI 化 + 14→4 Skill 瘦身收束 + 本机多副本清理；离线全量回归 103 项全绿）
- **剩余旧 Skill 能力全量 CLI 化（原生 CDP / 纯离线，零新增 `arcanedesk-cli` 依赖）**：
  - 入口与连接：`fvtt onboard`、`fvtt launch`（独立 `chrome-profile[-pl]` + 仅 `127.0.0.1`）、`fvtt check`（原生 CDP 体检，替代 `arcanedesk-cli tabs/doctor/world-info`）；根目录 `onboard.ps1` / `check.ps1` 改为薄转发器。
  - 公用角色卡域（DM & PL 共享 + 统一 `mode` 策略门禁）：新增顶层 `fvtt actor`（`cli/src/actor/`）覆盖 `list / show / set / item <list|show|backup|copy|create|update|delete> / make-token / create / set-token / translate`。PL 模式自动收紧至仅本人 `isOwner` + 叙事白名单，硬拒 GM 专属操作（`PL_MODE_BLOCKED`）；DM 模式支持原生 CDP `Actor.create`（`requestId` 幂等防重）与 `FilePicker.upload`。原有 `fvtt-dm actors` 与 `fvtt-pl actor` 保留无缝兼容。
  - 离线人物卡汉化：新增 `fvtt translate <extract|apply|compare|lookup|passage|glossary>` 与公共语料模块 `cli/src/core/corpus.ts`，硬锁 `class/subclass/race/background` 与 0 违规校验。
  - DM 备团与效果补齐：新增 `fvtt-dm plutonium <candidates|statblock|import>`、`fvtt-dm scene grid-preview`、`fvtt-dm rules --content <index> / --local`、`fvtt-dm effect templates / --template <name>`；静态资产与 Python 辅助脚本收口至 `cli/assets/` 与 `cli/src/helpers/`。
  - 战斗解耦边界：新增 `cli/src/core/combat-engine.ts` 接口，为第二阶段彻底脱离 `arcanedesk-cli` 做好接口隔离。
- **Skill 体系收束与本机清理**：
  - 原 14 个 `fvtt-*`（106,813 字符正文 + 53 个旧脚本）收束为 **4 个精简核心 Skill**（`fvtt-onboarding`、`fvtt-dm`、`fvtt-pl`、`fvtt-actor`，合计 9,556 字符、降重 91.1%、0 遗留脚本），深度知识无损下沉至按需读取的 `references/`。
  - `install.ps1` 新增 `-LinkCli`（开发态全局垫片直指仓库源码，免复制）与 `-CleanObsolete`；同步更新 `manifest.json`、`build.ps1`、`release.ps1`、`README.md`、`DEPENDENCIES.md`、`MAINTAINING.md`。
  - 本机重复副本清理（备份于 `C:\Users\nicho\.fvtt-assistant\backup\cleanup-20261220\`）：移出 `~/.claude/skills` 与 `~/.codex/skills` 中全部 21 个 `fvtt-*/arcane*` 副本，移出 `D:\DND\5E\.agents\fvtt-cli` 重复副本，将 `D:\DND\5E\.agents\skills` 同步为 4 个精简 `fvtt-*`（0 个上游 `arcane-*`），完整保留 `chrome-profile*`。
- **离线回归与构建门禁全绿**：
  - `tests/pl-mode-selftest/pl-cli.test.ts`：**53 passed, 0 failed**
  - `tests/dm-cli-selftest/dm-cli.test.ts`：**34 passed, 0 failed**
  - `tests/cli-extended-selftest/extended-cli.test.ts`（新增）：**16 passed, 0 failed**
  - `tests/dm-session-selftest/session.test.cjs`：**PASS**
  - `tests/dm-session-selftest/run-tests.ps1`：**SYNTAX_AND_GUARD_OK**（含 `skills/` 零旧脚本守卫）
  - `build.ps1 -CheckOnly`：**CHECK-OK**

---

## [v0.6.1] - 2026-12-20

### 核心变更（离线回归 + 真实 Foundry 13.351 / dnd5e 5.3.3 + 干净子代理对比实测全通过）
- **DM 薄 CLI 补齐战前/备团与快速布场层（5 个新子命令，总计 19 个子命令，零临时 `.js`、零第三方依赖、单 CDP WS 直连）**：
  - `fvtt-dm scene [show|list|capture] [--ascii]`：非战斗态直接读取场景尺寸、0-based 可玩格网范围（自动兼容 `sceneRect` 偏移）、已有 Token、墙体数与紧凑 ASCII 格网图，并支持 CDP 原生 `Page.captureScreenshot` 截屏。
  - `fvtt-dm actors [list|show]`：紧凑角色/怪物目录（46 个 Actor 仅 ~3.4KB，替代 600KB+ 原始 JSON 拉取），内置 2024 CR→XP 与自动异常标记（`hp_gt_max`、`huge_temp_hp`、`extreme_ability`、`zero_speed`、`test_name`、`hp_max_zero`、`no_items`/`no_activities`），支持 `--type`/`--folder`/`--min-cr`/`--max-cr`/`--search`/`--anomalies-only` 与精简战力卡 `show`。
  - `fvtt-dm token <list|spawn|update|remove|validate>`：防呆批量部署与校验——内部使用 `await actor.getTokenDocument(overrides)` 并强制写入 `actorId`（彻底杜绝 `prototypeToken.toObject()` 漏 `actorId` 导致的空壳 Token 返工），写入前自动校验越界与新旧重叠、提示跨墙，写入后自动回读验证并打印一键 `ROLLBACK` 命令。
  - `fvtt-dm encounter budget`：内置 2024 DMG 预算与 CR→XP 表（无多怪倍数），支持纯离线快算（`--party 6,6,6 --crs 5,3,1,1`）与直连读取队伍血量/怪物异常预警（`PARTY_WOUNDED` / `LOW_HP_PC` / `ACTION_ECONOMY`）。
  - `fvtt-dm journal <list|create|update|delete>`：默认仅 GM 可见（`ownership.default=0`），支持纯文本/简易 Markdown 自动转 HTML。
  - `fvtt-dm state`：无活动战斗时仍输出 `NO_ACTIVE_COMBAT`，并附带 `fvtt-dm scene` / `fvtt-dm actors` 引导提示。
- **Skill 规范重构与修坑**：
  - 重写 `skills/fvtt-encounter-design/SKILL.md`：区分「快速布场（Quick Stage，默认 4 步、严禁主动写 GM 日志/本地 `.md`/Pillow 标注图/临时 `.js`）」与「完整遭遇设计（Full Design）」，删除 `prototypeToken.toObject()` 坑示例，全局统一 0-based `(col, row)` 格坐标。
  - 同步更新 `skills/fvtt-deputy-dm/SKILL.md` 与 `skills/fvtt-combat-dm/SKILL.md` 的 `fvtt-dm` 子命令表。
- **离线回归 + 真机实测全通过**：
  - 离线测试：`tests/dm-cli-selftest/dm-cli.test.ts` 新增 `D14a`–`D14e` 后 **`34 passed, 0 failed`**；`tests/pl-mode-selftest/pl-cli.test.ts` **`53 passed, 0 failed`**；`tests/dm-session-selftest/session.test.cjs` **`PASS`**；全量 27 个浏览器端 JS async 语法检查通过。
  - 真机实测（Foundry `13.351` / `dnd5e 5.3.3` / 真实 46-Actor 场景「科沃斯村」）：`scene` / `actors` / `actors show` / `encounter budget` / `token spawn|remove|validate` / `journal create|delete` / `scene capture` 全部一次通过；以全新干净上下文子代理按原话指令实测布场（8 条 `fvtt-dm` 命令、0 个 `.js` 临时脚本、0 次返工、1 分 52 秒 / ~257K total tokens、`overlaps=0, oob=0, unbound=0` 一次验收通过）。

---

## [v0.6.0] - 2026-12-20

### 核心变更（离线回归 + 真实 Foundry 13.351 / dnd5e 5.3.3 / Midi-QOL 13.0.63 / DAE 13.0.28 全链路实测通过）

#### 1. DM 侧统一 Node 24/TS 薄 CLI（`fvtt dm` / `fvtt-dm`）与顶层模式选择（`fvtt mode`）—— 已实现 + 离线 & 真机全链路实测通过
测试环境：Foundry `13.351` / `dnd5e 5.3.3` / `MidiQOL 13.0.63` / `DAE 13.0.28` / `arcanedesk-cli 0.3.1` / Node.js `v24.19.0`，GM 账号 `Agent`，3 个临时独立棋子（`unlinked`）隔离沙盒，测后已全量清理。
- **顶层身份/模式选择命令（`fvtt mode` / `cli/src/core/mode.ts`）**
  - 支持 `fvtt mode`（交互终端弹出 `[1] DM（默认） / [2] PL（玩家）` 菜单选择；非交互终端安全输出当前模式不挂起）、`fvtt mode dm|pl|show`、`--interactive`、`--config`、`--json`，写 `.fvtt-assistant.json` 的 `mode` 并保留其他字段。真机验证 `mode=pl` 下 `fvtt-dm` 立即抛 `PL_MODE_BLOCKED`。
- **DM 侧完整薄 CLI（`cli/bin/fvtt-dm.ts` + `cli/src/dm/*`，14 个子命令，零第三方依赖，直连 CDP 单 WebSocket 复用）**
  - 只读 / 会话 / 监听：`state`（`--quick` 229ms、`--all-distances --list-actions` 674ms）、`actions`（330–541ms）、`uses`（139–242ms）、`session <audit|snapshot|options|start|watch|collect|stop|finish|report|reset>`（全生命周期 123–407ms；实测真实链接原卡 PC `布琳`/`雷恩`/`伊芙` + NPC 混编开战、`--require-unlinked` 拒链接卡、观察器准确捕获链接 PC `updateActor` 与 0HP 变化、`finish` 校验后仅删指定 Combat、`reset` 还原独立 PC）、`watch`（单 WS `Hooks.on('updateCombat'/'deleteCombat'/'createCombat'/'createChatMessage'/'updateChatMessage')`：真机发现 Midi-QOL 在 `updateChatMessage` 才回填命中目标，补充监听 `updateChatMessage` 并对 `targets` 去重后，不需过回合即可实时唤醒 `WATCH_TRIGGER via=updateChatMessage`）。
  - 核心写操作与账本：`ledger <show|init|spend|record|override|sync|journal|reconcile>`（187–428ms；预算超限 `BUDGET_EXCEEDED` 与 GM Journal 实测通过）、`move`（248–559ms；`--dry-run` 检出 `OA-CANDIDATE`、`--disengage` 扣附赠并隐藏 OA）、`action`（579ms 拦截 `Fireball` `placed-template` 并引导 `template`；1230–1396ms `Fire Bolt`/`Longsword` 实测走 midi + 扣账；269ms `legendaryResistance` 纯记账；修复 dnd5e 5.3.3 `activities.toObject()` 默认 `ad.name` 为空导致打印 `undefined` 的展示问题）、`run`（1691–1791ms 单 WS 复用 Guard + `move` + `bonus:disengage` + 真实攻击 `Longsword d20=17 total=25 hit=true dmg[1d8+5=9]` + `advance`；实测 Guard 准确拦截 `OCCUPIED` / `MOVEMENT_LIMIT` / 0HP 链接 PC `CHECK_DEATH_SAVE` 暂停，0HP NPC `双头巨人` 自动 `SKIP`）。
  - AoE / 手动兜底 / 效果 / 规则：`template`（CDP 原生 `Page.bringToFront` + Midi-QOL `Fireball` 全链 **2.02s** 完成，对比原 PS1 版 5.4s 提速 2.7 倍，双目标豁免/扣血/扣 3 环位/自动 `DEFEAT-SYNC` 全通过）、`aoe`（455ms 手动多目标豁免 + `DEFEAT-SYNC` + 聊天卡）、`manual <damage|heal|temp|set-hp|consume|condition|deathsave|chat>`（276–634ms 全模式实测通过，含原生 `rollDeathSave` 与修复 `--add`/`--remove` 含同一条件时的冲突 bug）、`effect <list|show|create|delete>`（241–274ms，DAE `allValidSpecKeys` 校验与 `applied=true` 实测通过）、`rules <keyword>`（直连本地 5E 不全书命中 332 条）。
  - 严格隔离与兼容：强制 `mode=gm`（`PL_MODE_BLOCKED`）与 GM 账号（`DM_REQUIRES_GM`）；所有修改账本的命令统一镜像写入 `<ledgerDir>\<battleId>\ledger.json`；保留全部原 `.ps1` 脚本兼容，新增免 PATH 兜底启动器 `skills/fvtt-combat-dm/scripts/fvtt-dm.mjs`；更新 `install.ps1`（`fvtt-dm.cmd` 垫片）、`build.ps1`、`release.ps1` 与相关 `SKILL.md`。
- **离线自测全绿**：
  - 新增 `tests/dm-cli-selftest/dm-cli.test.ts`（零依赖 Fake CDP + mock `arcanedesk-cli` + mock 规则 HTTP 服务）：**`29 passed, 0 failed`**（已接入 `release.ps1` 门禁）。
  - `tests/pl-mode-selftest/pl-cli.test.ts`：**`53 passed, 0 failed`**。
  - `tests/dm-session-selftest/session.test.cjs`：**`PASS`**；全量浏览器 JS async 语法检查（23 个）与 `.ps1` AST 语法检查（42 个）通过。

#### 2. PL 侧薄 CLI 增强（`81513a2`，已实现 + 真机实测通过）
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
  - 离线自测：`tests/pl-mode-selftest/pl-cli.test.ts` **`53 passed, 0 failed`**（新增 C30~C33）；`tests/dm-cli-selftest/dm-cli.test.ts` **`29 passed, 0 failed`**；`tests/dm-session-selftest/run-tests.ps1` **`PASS`**。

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

# FVTT Assistant · CLI 化与本机 Skill 清理现状

> 更新时间：2026-12-20（v0.7.0 方案 1 收束已完成）

---

## 1. 已完成收束总览

| 维度 | 清理前（v0.6.1） | 清理后（v0.7.0） |
|---|---|---|
| 顶层 `fvtt-*` Skill 数量 | 14 个 | **4 个**（`fvtt-onboarding`、`fvtt-dm`、`fvtt-pl`、`fvtt-actor`） |
| `SKILL.md` 正文总字符 | 106,813 字符 | **9,556 字符**（降重 **91.1%**） |
| `skills/` 内遗留脚本 | 32 个 `.ps1` + 21 个 `.js/.mjs/.py` | **0 个**（全部收敛至 `cli/`，测试含零遗留守卫） |
| 全局重复 Skill 副本 | `~/.claude/skills` 21 个、`~/.codex/skills` 21 个 | **0 个**（已备份至 `C:\Users\nicho\.fvtt-assistant\backup\cleanup-20261220\`） |
| 跑团工作区 `D:\DND\5E\.agents\skills` | 21 个（14 `fvtt-*` + 7 `arcane-*`） | **4 个**精简 `fvtt-*`（0 上游 `arcane-*`） |
| CLI 副本与全局垫片 | `D:\DND\5E\.agents\fvtt-cli` 重复副本 | 已移除重复副本；`%APPDATA%\npm\fvtt*.cmd` 直指 `D:\FvttAssistant\cli\bin\fvtt*.ts` |

---

## 2. 全量 CLI 化覆盖（v0.7.0，全部原生 CDP / 纯离线，无新增 `arcanedesk-cli` 依赖）

- **入口与连接**：`fvtt mode` / `fvtt onboard` / `fvtt launch` / `fvtt check`（原生 CDP 体检，替代 `tabs/doctor/world-info`）
- **公用角色卡域（DM & PL 共享 + 统一 `mode` 策略门禁）**：`fvtt actor <list|show|set|item|make-token|create|set-token|translate>`
  - PL 模式自动收紧至 `isOwner` + 叙事白名单，GM 专属建卡/传图/物品增删硬拒 `PL_MODE_BLOCKED`；
  - DM 模式支持原生 CDP `Actor.create` / `FilePicker.upload`（带 `requestId` 幂等防重）与完整内嵌 Item CRUD。
- **离线人物卡汉化**：`fvtt translate <extract|apply|compare|lookup|passage|glossary>`（共享 `cli/src/core/corpus.ts`，硬锁 `class/subclass/race/background`）。
- **DM / 副 DM 补齐**：`fvtt-dm plutonium <candidates|statblock|import>`、`fvtt-dm scene grid-preview`、`fvtt-dm rules --local/--content`、`fvtt-dm effect templates / --template`。
- **战斗引擎解耦边界**：所有剩余外部 `arcanedesk-cli` 战斗委托已收口至 `cli/src/core/combat-engine.ts` 接口，下一阶段只需实现原生战斗引擎即可彻底脱离 `arcanedesk-cli`。

---

## 3. 安全保留项核实

- `C:\Users\nicho\.fvtt-assistant\chrome-profile` 与 `chrome-profile-pl`：完整保留，未触碰。
- 备份目录：`C:\Users\nicho\.fvtt-assistant\backup\cleanup-20261220\`（含清理前全部全局与工作区 Skill 及 `fvtt-cli` 副本，确认无误后可随时自行删除）。

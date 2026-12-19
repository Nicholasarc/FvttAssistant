---
name: fvtt-combat-pc
description: 代操 Foundry VTT dnd5e 的玩家角色模板（character）时使用：读角色资源与已准备法术、额外攻击/附赠动作/升环/专注、自指 rider 的手动结算、模板法术。通用战斗流程与脚本见 fvtt-combat-dm。
---

# 代操玩家模板（character）

> **注意**：本 skill 是 GM/副 DM 侧代操玩家角色模板（走 runner/`use-action` 等 GM 路径）。若本次身份是 **PL（玩家）**（`mode=pl`），请用 `fvtt-pl-mode`（`mode=pl` 时 GM/副 DM 脚本会被硬拦截 `PL_MODE_BLOCKED`）。

先读 `fvtt-combat-dm` 的通用流程、脚本和契约；本 skill 只写玩家模板多出来的规范。

## 开局读卡（一次读完，压缩记到 `.tmp\battle-<id>-pc.json` 之类）
- HP/AC/速度、属性调整、熟练加值；**装备中**的武器：命中加值、伤害骰、精通（mastery）、是否装备。
- 施法关键属性与 DC、法术位（`system.spells.spellN.value/max`）、其它有限资源（`system.resources`、`item.system.uses`）、专注。
- **已准备**：`spell.system.prepared` 1=已准备，2=始终准备，0=未准备。`availableActionIds` 连未准备法术也列，**不能全当可用**；只用已准备且还有位/资源的。
- 同名多个 activity 要按 `actions[].id` 选（如灼热斩有两条 save）。

## 回合结构（动作经济）
- 一回合：动作 + 附赠动作 + 移动（+自由互动）。思考时先定“这回合要爆发/控制/自保/救人”，再挑牌。
- **额外攻击**：攻击动作可打多次 → 同一 actionId 连续 execute-turn（advance:false）或放进同一个 `actions[]`。
- 附赠动作单独一个 op，与动作不冲突；升环用 `input.spellLevel: N`。
- **自指（mode=self）的伤害/功能不指向敌人**：先读 `item.system.description`，判断它是不是“命中后追加”/自身增益/自身光环；直接丢给 execute-turn 可能作用到自己。
- CLI 没有 contract 的合法特性（附赠治疗、斩、祝福等）→ debug-eval 手动结算：Roll → `applyDamage` 或改 HP → 扣法术位/uses → ChatMessage；每次回读资源确认。
- 专注：施放/维持要记账；受伤触发体质豁免 DC=max(10,伤害/2)；不要同时维持两个；执行后回读 `concentration`。
- 0 HP：昏迷，不能行动；不代玩家掷死亡豁免，除非用户要求。`fvtt-combat-runner.ps1` 遇到 0 HP 玩家角色会由 Guard 抛出 `CHECK_DEATH_SAVE` 暂停，不再自动跳过。
- 战前体检/开战/页面观察器采集与战报复盘见同级 `fvtt-combat-dm` 的 `fvtt-session.ps1`。

## 模板法术（placed-template）
- 这类 activity 的 `inputContract.execution == "wait-for-human"`，默认 execute-turn 会卡在等人放模板；`fvtt-deputy-action.ps1` 会拒绝。
- **走 `fvtt-deputy-template.ps1`（2026-12-19 实测跑通整条链）**：`-TokenId <施法者> -ItemName "<法术>" -AtTokenId <目标> | -ToCol/-ToRow | -X/-Y [-Direction] [-Cost action]` → 代码放模板，midi 自己算 autoTarget/豁免/伤害/扣法术位。见 `fvtt-deputy-dm` §4。
- 先按法术描述判几何与范围（cone/sphere/line…），放点自己定；`-DryRun` 只看解析。
- `template=self` 的 placed-template 不一定 AoE（可能是自身增益/斩式），先看描述，别乱用 `-AtTokenId`。

## 案例
- 具体战役的角色数值、对局过程、工具坑请记在你自己的本地笔记里，不写回本 skill。

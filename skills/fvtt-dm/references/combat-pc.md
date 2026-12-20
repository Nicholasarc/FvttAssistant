# 代操玩家模板（character）

> **注意**：本参考面向 GM / 副 DM 侧代操玩家角色模板（统一使用 `fvtt-dm` CLI）。若本次身份是 **PL（玩家）**（`mode=pl`），请使用 `fvtt-pl` 技能（`mode=pl` 下 `fvtt-dm` 会被硬拦截 `PL_MODE_BLOCKED`）。

先遵循 `fvtt-dm` 的通用规范与 Midi-QOL / DAE 优先原则；本页补充代操玩家角色（`character`）时的额外注意事项。

## 开局读卡（用 CLI 紧凑读取，不手写侦查脚本）
- 战前用 `fvtt-dm actors show <name>` + `fvtt-dm actions --token <name> --all`（必要时 `fvtt-dm uses --token <name>`）一次摸清：
  - HP/AC/速度、属性调整与豁免、法术位（`spellN`）、有限次特性（`item.system.uses`）；
  - 装备武器与特性 Activity（同名多个 activity 按 `act:<itemId>:<activityId>` 精确选择）。
- **已准备法术**：`fvtt-dm actions` 已自动过滤 `prepared=0` 的未准备法术与 `automationOnly` 活动，并标注 `[无可用环位]` / `[次数已空]`。
- **战中回读**：用 `fvtt-dm state --brief` 单 WS 一次读取当前行动者的 HP、专注、法术位、`itemUses`、动作经济余量、存活目标 ActiveEffects 与最近掷骰。

## 回合结构（动作经济与 Midi-QOL 优先）
- 一回合：动作 + 附赠动作 + 移动（+ 自由互动）。先定本回合战术目标（爆发/控制/自保/救人），再选牌。
- **额外攻击 / 同回合连续动作**：无分支依赖的移动与连击合并到一次 `fvtt-dm run --file <plan.json>`（`advance: false` 可停在当前回合内继续补附赠动作）；需要看中间骰点再分支的节点再拆开调用。
- 附赠动作单独一个 op，与动作不冲突；升环用 `input.spellLevel: N`（或 `fvtt-dm action --spell-level N`）。施法须遵守单回合限制（2024 默认：单回合最多 1 个法术位施法；2014：附赠施法后同回合另一法术仅限 1 动作戏法），详见 `combat-rules-checklist.md`。
- **优先走 Midi-QOL / DAE**：优劣势（如 2024 削弱 1Attack 劣势、援助优势）优先通过 `fvtt-dm effect create --template ...` 交由 Midi-QOL / DAE 自动结算与抵销；物品/法术的友军排除、重击、命中附带效果以世界内 Foundry / Midi-QOL 配置为准，不在 CLI 侧强行绕过。
- **代操时的反应与豁免弹窗**：若已获用户明确授权在 DM 模式代操该玩家角色，当攻击/法术触发 Midi-QOL 反应或豁免窗（`RESOLVE_DIALOG` 并回显 `DIALOG id=... buttons=[...]`）时，由 AI 自行根据当前血量、法术位与威胁度决定是否施放护盾术/法术反制或跳过，然后用 `fvtt-dm dialog click --button "<按钮>" [--option "<反应项>"]` 点击原生弹窗交回 Midi-QOL 结算，再 `state --brief` 回读确认（绝不重放原攻击）。
- **自指（`mode=self`）的伤害/功能不指向敌人**：先核对物品作用对象，判断它是自身增益、自身光环还是触发式追加效果，避免误指自己或误传目标。
- **确无自动化配置的合法特性**（如世界未配宏的纯手工回血/扣资源/状态）：使用 `fvtt-dm manual <damage|heal|temp|consume|condition|deathsave|chat>` 兜底，并用 `fvtt-dm action --record-only --cost <kind>` 补记动作经济。
- **专注**：专注维持、覆盖与受伤体质豁免交由 Midi-QOL 自动处理；AI 仅在主动施放新专注法术前核对 `state --brief` 中的 `conc=` 字段，避免无意覆盖现有专注。
- **0 HP 玩家角色**：昏迷，不能行动；除非用户明确要求，不代玩家掷死亡豁免。`fvtt-dm run` 与 `fvtt-dm next-turn` 遇到 0 HP 玩家角色会由 Guard 抛出 `CHECK_DEATH_SAVE` 暂停，不会自动跳过。
- 战前体检/开战/观察器采集与战报复盘统一用 `fvtt-dm session <audit|start|watch|collect|stop|finish|report|reset>`。

## 模板法术（`placed-template`）
- 这类 activity 的 `inputContract.execution == "wait-for-human"`，`fvtt-dm action` 与 `fvtt-dm run` 会直接拒绝。
- 统一走 `fvtt-dm template --token <施法者> --item "<法术>" (--at-token <目标> | --to-col <c> --to-row <r> | --x <px> --y <px>) [--direction <deg>] [--cost action]`：由代码放模板，交由 Midi-QOL 按法术自身配置自动选目标、豁免、算伤与扣法术位。
- 先用 `--dry-run` 预检解析与落点；`template=self` 的模板不一定是 AoE，不要盲传 `--at-token`。

## 案例
- 具体战役的角色数值、对局过程与世界配置坑请记在本地笔记里，不写回本 skill。

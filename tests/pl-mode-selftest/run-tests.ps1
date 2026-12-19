#requires -Version 7
# fvtt-pl-mode 离线端到端自测（假 CLI + 模拟 Foundry 页面对象）。不联网、不开浏览器、不写真实世界。
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$ws = Join-Path $root 'ws'
$fixture = Join-Path $root 'fixture.json'
$state = Join-Path $root 'state.json'
$scripts = Join-Path $repo 'skills\fvtt-pl-mode\scripts'
$env:FVTT_CLI_EXE = Join-Path $root 'fake-cli.ps1'
$env:PL_TEST_STATE = $state
$env:FVTT_PL_NO_POPUP = '1'
Remove-Item Env:FVTT_MODE -ErrorAction SilentlyContinue
Remove-Item Env:FVTT_ASSISTANT_CONFIG -ErrorAction SilentlyContinue
$script:results = [System.Collections.Generic.List[object]]::new()
function Reset-State { Copy-Item -LiteralPath $fixture -Destination $state -Force; Remove-Item -Recurse -Force (Join-Path $ws '.pl-state') -ErrorAction SilentlyContinue }
function Get-State { Get-Content -Raw -LiteralPath $state | ConvertFrom-Json -AsHashtable }
function Set-State([scriptblock]$mut) { $s = Get-State; & $mut $s; $s | ConvertTo-Json -Depth 60 | Set-Content -LiteralPath $state -Encoding utf8 }
function Run([string]$name, [string[]]$argList) {
  Push-Location $ws
  try {
    $out = & pwsh -NoProfile -File (Join-Path $scripts $name) @argList 2>&1 | Out-String
    return [pscustomobject]@{ Out = $out; Code = $LASTEXITCODE }
  } finally { Pop-Location }
}
function Check([string]$name, [bool]$cond, [string]$detail = '') {
  $script:results.Add([pscustomobject]@{ Name = $name; Pass = $cond; Detail = $detail })
  $tag = if ($cond) { 'PASS' } else { 'FAIL' }
  Write-Output ("[{0}] {1}{2}" -f $tag, $name, $(if (-not $cond -and $detail) { " :: " + ($detail -replace '\s+', ' ').Substring(0, [Math]::Min(300, ($detail -replace '\s+', ' ').Length)) } else { '' }))
}
function Write-Rec([string]$path, $obj) { $obj | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $path -Encoding utf8 }
function Get-RecId([string]$out) { if ($out -match 'PL_REC id=(r-[A-Za-z0-9]+)') { return $Matches[1] } return $null }
function GoodRec {
  return [ordered]@{
    summary = '地精已在长剑 5ft 内，HP 10/12。'
    options = @(
      [ordered]@{ id = 'A'; label = '长剑攻击地精'; rationale = '命中即可能击杀'; risk = '需近身'; executable = $true; ops = @([ordered]@{ actionId = 'a2_slash'; targetTokenIds = @('tok-gob'); input = [ordered]@{ attackRollMode = 'normal' } }) },
      [ordered]@{ id = 'B'; label = '撤退到石柱后'; rationale = '自保'; risk = '失去进攻节奏'; executable = $false; manual = '移动 30ft；一键执行不含移动' }
    )
  }
}

# ---- T1-T2 status ----
Reset-State
$r = Run 'fvtt-pl-status.ps1' @()
Check 'T1 status: 本人/战斗/我的回合/仅自己的卡' ($r.Code -eq 0 -and $r.Out -match 'PL TURN mine=yes' -and $r.Out -match 'ACTOR \[actor-pc\] 艾拉' -and $r.Out -notmatch '别人的卡' -and $r.Out -match 'PL MY ACTORS n=1') $r.Out
$r = Run 'fvtt-pl-status.ps1' @('-Actions')
Check 'T2 status -Actions: 3 个动作并标出 wait-for-human' ($r.Code -eq 0 -and $r.Out -match 'PL ACTIONS n=3' -and $r.Out -match 'a2_fireball.*exec=wait-for-human') $r.Out

# ---- T3-T10 actor ----
Reset-State
$r = Run 'fvtt-pl-actor.ps1' @('-Action', 'list')
Check 'T3 actor list' ($r.Code -eq 0 -and $r.Out -match '艾拉' -and $r.Out -notmatch '别人的卡' -and $r.Out -match 'items=2') $r.Out
$r = Run 'fvtt-pl-actor.ps1' @('-Action', 'show', '-Actor', 'actor-pc')
Check 'T4 actor show 含资料与物品清单' ($r.Code -eq 0 -and $r.Out -match '旧背景' -and $r.Out -match 'FIELD name' -and $r.Out -match 'ITEM \[itm-sword\] 长剑') $r.Out
$r = Run 'fvtt-pl-actor.ps1' @('-Action', 'show', '-Actor', 'actor-pc', '-Item', '长剑', '-Field', 'system.description.value')
Check 'T5 actor show item field' ($r.Code -eq 0 -and $r.Out -match '一把长剑。') $r.Out
$r = Run 'fvtt-pl-actor.ps1' @('-Action', 'set', '-Actor', 'actor-pc', '-Set', 'system.details.trait=谨慎冷静')
$st = Get-State
Check 'T6 set 白名单叙事字段默认预演不写入' ($r.Code -eq 0 -and $r.Out -match 'PL SET-DRYRUN' -and $r.Out -match 'DIFF system.details.trait' -and $st.actors[0].system.details.trait -ne '谨慎冷静') $r.Out
$patchFile = Join-Path $root 'patch1.json'
[ordered]@{ 'system.details.trait' = '谨慎冷静'; 'system.details.biography.value' = '新的背景' } | ConvertTo-Json | Set-Content -LiteralPath $patchFile -Encoding utf8
$r = Run 'fvtt-pl-actor.ps1' @('-Action', 'set', '-Actor', 'actor-pc', '-PatchFile', $patchFile, '-Apply')
$st = Get-State
$newReceipts = @(Get-ChildItem (Join-Path $ws '.pl-state\pl\receipts') -Filter 'actor-*.json' -ErrorAction SilentlyContinue)
Check 'T7 set -Apply 写白名单字段并回读一致' ($r.Code -eq 0 -and $r.Out -match 'PL SET-OK' -and $st.actors[0].system.details.trait -eq '谨慎冷静' -and $st.actors[0].system.details.biography.value -eq '新的背景' -and $newReceipts.Count -ge 1) $r.Out
$r = Run 'fvtt-pl-actor.ps1' @('-Action', 'set', '-Actor', 'actor-pc', '-Set', 'system.attributes.hp.value=999', '-Apply')
$st = Get-State
Check 'T8 严禁改数值字段（HP/等级等 → PL_FIELD_NOT_ALLOWED 且零写入）' ($r.Code -ne 0 -and $r.Out -match 'PL_FIELD_NOT_ALLOWED' -and [int]$st.actors[0].system.attributes.hp.value -eq 20) $r.Out
$r = Run 'fvtt-pl-actor.ps1' @('-Action', 'show', '-Actor', 'actor-other')
Check 'T9 未拥有的 Actor 不可见/不可改' ($r.Code -ne 0 -and $r.Out -match 'PL_ACTOR_NOT_FOUND_OR_NOT_OWNED') $r.Out
$r = Run 'fvtt-pl-actor.ps1' @('-Action', 'set', '-Actor', 'actor-pc', '-Item', '长剑', '-Set', 'system.description.value=更好的描述', '-Apply')
$st = Get-State
Check 'T10 物品描述修改（-Item 白名单字段）' ($r.Code -eq 0 -and $r.Out -match 'PL SET-OK' -and $st.actors[0].items[0].system.description.value -eq '更好的描述') $r.Out
$r = Run 'fvtt-pl-actor.ps1' @('-Action', 'set', '-Actor', 'actor-pc', '-Item', '长剑', '-Set', 'system.quantity=99', '-Apply')
$st = Get-State
Check 'T10b 严禁改物品数值字段（system.quantity → PL_FIELD_NOT_ALLOWED 且零写入）' ($r.Code -ne 0 -and $r.Out -match 'PL_FIELD_NOT_ALLOWED' -and [int]$st.actors[0].items[0].system.quantity -ne 99) $r.Out

# ---- T11 GM session refusal ----
Reset-State
Set-State { param($s) $s.user.isGM = $true }
$r = Run 'fvtt-pl-status.ps1' @()
Check 'T11 GM 账号严格拒绝（PL_REQUIRES_NON_GM）' ($r.Code -ne 0 -and $r.Out -match 'PL_REQUIRES_NON_GM') $r.Out
$r = Run 'fvtt-pl-watch.ps1' @('-TimeoutSec', '5', '-IntervalMs', '300')
Check 'T11b GM 账号下监听立即拒绝（PL_WATCH_REFUSED）' ($r.Code -ne 0 -and $r.Out -match 'PL_WATCH_REFUSED' -and $r.Out -match 'PL_REQUIRES_NON_GM') $r.Out

# ---- T12-T13 watch ----
Reset-State
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$r = Run 'fvtt-pl-watch.ps1' @('-BattleId', 'combat-1', '-TimeoutSec', '8', '-IntervalMs', '300')
Check 'T12 监听：轮到我 → PL_MY_TURN' ($r.Code -eq 0 -and $r.Out -match 'PL_MY_TURN round=2 index=0 token=tok-pc') $r.Out
Write-Output ("    watch elapsed={0}ms" -f $sw.ElapsedMilliseconds)
Set-State { param($s) $s.combat.activeTokenId = 'tok-gob'; $s.turnContext.turn.tokenId = 'tok-gob'; $s.turnContext.turn.name = '地精'; $s.turnContext.turn.actorId = 'npc-goblin' }
$r = Run 'fvtt-pl-status.ps1' @()
Check 'T13a 别人回合 status mine=no' ($r.Code -eq 0 -and $r.Out -match 'PL TURN mine=no') $r.Out
$r = Run 'fvtt-pl-watch.ps1' @('-BattleId', 'combat-1', '-TimeoutSec', '2', '-IntervalMs', '500')
Check 'T13b 别人回合 watch 超时' ($r.Code -eq 0 -and $r.Out -match 'PL_TIMEOUT') $r.Out
$recFile = Join-Path $root 'rec-noturn.json'; Write-Rec $recFile (GoodRec)
$r = Run 'fvtt-pl-recommend.ps1' @('-File', $recFile)
Check 'T13c 别人回合不能登记推荐' ($r.Code -ne 0 -and $r.Out -match 'PL_NOT_MY_TURN') $r.Out

# ---- T14-T20 recommend + execute ----
Reset-State
$recBad = [ordered]@{ summary = 'x'; options = @([ordered]@{ id = 'A'; label = '火球'; executable = $true; ops = @([ordered]@{ actionId = 'a2_fireball'; targetTokenIds = @('tok-gob') }) }) }
$recBadFile = Join-Path $root 'rec-bad-fireball.json'; Write-Rec $recBadFile $recBad
$r = Run 'fvtt-pl-recommend.ps1' @('-File', $recBadFile)
Check 'T14 executable 选项含 wait-for-human 动作 → 拒绝登记' ($r.Code -ne 0 -and $r.Out -match 'PL_REC_INVALID' -and $r.Out -match 'immediate') $r.Out
$recBad2 = [ordered]@{ options = @([ordered]@{ id = 'A'; label = '打幽灵'; executable = $true; ops = @([ordered]@{ actionId = 'a2_slash'; targetTokenIds = @('tok-ghost') }) }) }
$recBad2File = Join-Path $root 'rec-bad-target.json'; Write-Rec $recBad2File $recBad2
$r = Run 'fvtt-pl-recommend.ps1' @('-File', $recBad2File)
Check 'T14b 目标不在场景 → 拒绝' ($r.Code -ne 0 -and $r.Out -match 'PL_REC_INVALID' -and $r.Out -match '不在当前场景') $r.Out
$recGood = Join-Path $root 'rec-good.json'; Write-Rec $recGood (GoodRec)
$r = Run 'fvtt-pl-recommend.ps1' @('-File', $recGood)
$recId = Get-RecId $r.Out
Check 'T15 推荐登记成功（A 可执行 / B 手动）' ($r.Code -eq 0 -and $recId -and $r.Out -match 'OPTION A exec=1' -and $r.Out -match 'OPTION B exec=0' -and (Test-Path (Join-Path $ws ".pl-state\pl\recommendations\$recId.json"))) $r.Out
$r = Run 'fvtt-pl-execute.ps1' @('-RecId', $recId, '-Option', 'A')
$st = Get-State
Check 'T16 不带 -Confirm → NEEDS_CONFIRM(3) 且零写入' ($r.Code -eq 3 -and $r.Out -match 'NEEDS_CONFIRM' -and -not $st.ContainsKey('executeCalls')) $r.Out
$r = Run 'fvtt-pl-execute.ps1' @('-RecId', $recId, '-Option', 'A', '-DryRun')
$st = Get-State
Check 'T17 -DryRun → 0 且零写入' ($r.Code -eq 0 -and $r.Out -match 'PL_EXEC DRYRUN' -and -not $st.ContainsKey('executeCalls')) $r.Out
$r = Run 'fvtt-pl-execute.ps1' @('-RecId', $recId, '-Option', 'A', '-Confirm')
$st = Get-State
$gob = @($st.npcs | Where-Object { $_.id -eq 'npc-goblin' })[0]
$recData = Get-Content -Raw (Join-Path $ws ".pl-state\pl\recommendations\$recId.json") | ConvertFrom-Json
Check 'T18 -Confirm 一键执行：1 次 execute-turn、advance=false、目标正确、防超游不泄敌方精确 HP、回执落盘' ($r.Code -eq 0 -and $r.Out -match 'PL_EXEC DONE' -and @($st.executeCalls).Count -eq 1 -and $st.executeCalls[0].args.advance -eq $false -and @($st.executeCalls[0].args.actions[0].targetTokenIds)[0] -eq 'tok-gob' -and [int]$gob.system.attributes.hp.value -eq 3 -and $recData.status -eq 'executed' -and $r.Out -match 'hp=hidden' -and $r.Out -notmatch '10->3' -and (Test-Path (Join-Path $ws ".pl-state\pl\receipts\$recId.json"))) $r.Out
$r2 = Run 'fvtt-pl-execute.ps1' @('-RecId', $recId, '-Option', 'A', '-Confirm')
$st = Get-State
Check 'T19 同一推荐不能重复执行（exit 4，仍只有 1 次调用）' ($r2.Code -eq 4 -and $r2.Out -match 'CONSUMED' -and @($st.executeCalls).Count -eq 1) $r2.Out
$r = Run 'fvtt-pl-recommend.ps1' @('-File', $recGood)
$recId2 = Get-RecId $r.Out
$callsBefore = @((Get-State).executeCalls).Count
Set-State { param($s) $s.combat.round = 3; $s.turnContext.turn.round = 3 }
$r = Run 'fvtt-pl-execute.ps1' @('-RecId', $recId2, '-Option', 'A', '-Confirm')
$st = Get-State
Check 'T20 回合变化 → STALE(4) 且不调用 execute-turn' ($r.Code -eq 4 -and $r.Out -match 'STALE' -and @($st.executeCalls).Count -eq $callsBefore) $r.Out

# ---- T21 expired ----
Reset-State
$r = Run 'fvtt-pl-recommend.ps1' @('-File', $recGood); $recId3 = Get-RecId $r.Out
$rp = Join-Path $ws ".pl-state\pl\recommendations\$recId3.json"; $rd = Get-Content -Raw $rp | ConvertFrom-Json; $rd.expiresAt = (Get-Date).AddMinutes(-5).ToString('o'); $rd | ConvertTo-Json -Depth 30 | Set-Content -LiteralPath $rp -Encoding utf8
$r = Run 'fvtt-pl-execute.ps1' @('-RecId', $recId3, '-Option', 'A', '-Confirm')
$st = Get-State
Check 'T21 过期推荐 → EXPIRED(4) 且不执行' ($r.Code -eq 4 -and $r.Out -match 'EXPIRED' -and -not $st.ContainsKey('executeCalls')) $r.Out

# ---- T22 indeterminate / T23 rejected ----
Reset-State
Set-State { param($s) $s.executeStatus = 'indeterminate' }
$r = Run 'fvtt-pl-recommend.ps1' @('-File', $recGood); $recId4 = Get-RecId $r.Out
$r = Run 'fvtt-pl-execute.ps1' @('-RecId', $recId4, '-Option', 'A', '-Confirm')
$st = Get-State; $recData = Get-Content -Raw (Join-Path $ws ".pl-state\pl\recommendations\$recId4.json") | ConvertFrom-Json
Check 'T22a indeterminate → STOP(5)、记录 indeterminate、1 次调用' ($r.Code -eq 5 -and $r.Out -match 'STOP-INDETERMINATE' -and $recData.status -eq 'indeterminate' -and @($st.executeCalls).Count -eq 1) $r.Out
$r = Run 'fvtt-pl-execute.ps1' @('-RecId', $recId4, '-Option', 'A', '-Confirm')
$st = Get-State
Check 'T22b 不确定状态禁止重放（再次 exit 5，仍 1 次调用）' ($r.Code -eq 5 -and $r.Out -match 'INDETERMINATE' -and @($st.executeCalls).Count -eq 1) $r.Out
Reset-State
Set-State { param($s) $s.executeStatus = 'rejected'; $s.executeResponse = [ordered]@{ status = 'rejected'; code = 'INPUT_INVALID'; message = 'simulated reject' } }
$r = Run 'fvtt-pl-recommend.ps1' @('-File', $recGood); $recId5 = Get-RecId $r.Out
$r = Run 'fvtt-pl-execute.ps1' @('-RecId', $recId5, '-Option', 'A', '-Confirm')
$st = Get-State; $recData = Get-Content -Raw (Join-Path $ws ".pl-state\pl\recommendations\$recId5.json") | ConvertFrom-Json
Check 'T23 rejected → exit 1、记录 failed（不重试）' ($r.Code -eq 1 -and $r.Out -match 'REJECTED' -and $recData.status -eq 'failed' -and @($st.executeCalls).Count -eq 1) $r.Out

# ---- T24-T26 misc guards ----
Reset-State
$r = Run 'fvtt-pl-recommend.ps1' @('-File', $recGood); $recId6 = Get-RecId $r.Out
$r = Run 'fvtt-pl-execute.ps1' @('-RecId', $recId6, '-Option', 'Z', '-Confirm')
$st = Get-State
Check 'T24 不存在的选项 → 拒绝且零调用' ($r.Code -ne 0 -and $r.Out -match 'PL_OPTION_NOT_FOUND' -and -not $st.ContainsKey('executeCalls')) $r.Out
$r = Run 'fvtt-pl-execute.ps1' @('-RecId', $recId6, '-Option', 'B', '-Confirm')
Check 'T25 手动选项不可一键执行 → MANUAL(4)' ($r.Code -eq 4 -and $r.Out -match 'PL_EXEC MANUAL') $r.Out
Set-State { param($s) $s.user.id = 'u-other'; $s.user.name = '玩家乙' }
$r = Run 'fvtt-pl-execute.ps1' @('-RecId', $recId6, '-Option', 'A', '-Confirm')
Check 'T26 别人的推荐不能执行' ($r.Code -ne 0 -and $r.Out -match 'PL_REC_OTHER_USER') $r.Out

# ---- T27-T28 严格模式隔离（mode=pl 与 GM 脚本硬互斥） ----
Reset-State
$env:FVTT_MODE = 'gm'
$r = Run 'fvtt-pl-status.ps1' @()
Remove-Item Env:FVTT_MODE
Check 'T27 mode=gm 时 PL 脚本拒绝（PL_MODE_NOT_ACTIVE）' ($r.Code -ne 0 -and $r.Out -match 'PL_MODE_NOT_ACTIVE') $r.Out
$deputyCommon = Join-Path $repo 'skills\fvtt-deputy-dm\scripts\deputy-common.ps1'
$t28 = Join-Path $root 't28-dot-source.ps1'
Set-Content -LiteralPath $t28 -Encoding utf8 -Value @("& { . '$($deputyCommon.Replace("'", "''"))'; Write-Output 'DEPUTY_COMMON_OK' }")
$env:FVTT_MODE = 'pl'
Push-Location $ws
try { $out = & pwsh -NoProfile -File $t28 2>&1 | Out-String; $code = $LASTEXITCODE } finally { Pop-Location }
Remove-Item Env:FVTT_MODE
Check 'T28 mode=pl 时 deputy-common 硬拦截 GM/副 DM 脚本（PL_MODE_BLOCKED）' ($code -ne 0 -and $out -match 'PL_MODE_BLOCKED') $out

# ---- T29-T30 身份记录 fvtt-mode.ps1 ----
$cfgPath = Join-Path $ws '.fvtt-assistant.json'
$beforeCfg = Get-Content -Raw -LiteralPath $cfgPath | ConvertFrom-Json -AsHashtable
$r = Run '..\..\fvtt-onboarding\scripts\fvtt-mode.ps1' @('-Mode', 'dm', '-ConfigPath', $cfgPath)
$afterDm = Get-Content -Raw -LiteralPath $cfgPath | ConvertFrom-Json -AsHashtable
Check 'T29 fvtt-mode -Mode dm 写 mode=gm 且保留其它配置' ($r.Code -eq 0 -and $afterDm.mode -eq 'gm' -and $afterDm.targetUrl -eq $beforeCfg.targetUrl -and $afterDm.stateDir -eq $beforeCfg.stateDir -and $r.Out -match 'FVTT IDENTITY DM') $r.Out
$r = Run '..\..\fvtt-onboarding\scripts\fvtt-mode.ps1' @('-Mode', 'pl', '-ConfigPath', $cfgPath)
$afterPl = Get-Content -Raw -LiteralPath $cfgPath | ConvertFrom-Json -AsHashtable
Check 'T30 fvtt-mode -Mode pl 写 mode=pl 且保留其它配置' ($r.Code -eq 0 -and $afterPl.mode -eq 'pl' -and $afterPl.targetUrl -eq $beforeCfg.targetUrl -and $r.Out -match 'FVTT IDENTITY PL') $r.Out

# ---- T31-T36 v0.4.4 PL 修复回归 ----
Reset-State
Set-State { param($s) $s.actors[0].items[0].system.uses = [ordered]@{ value = 2; max = 3; spent = 1 } }
$r = Run 'fvtt-pl-status.ps1' @()
Check 'T31 status 展示 dnd5e 5.x itemUses 与实测距离 PL DIST' ($r.Code -eq 0 -and $r.Out -match 'uses=\[长剑=2/3\]' -and $r.Out -match 'PL DIST from=tok-pc') $r.Out

$r = Run 'fvtt-pl-actor.ps1' @('-Action', 'show', '-Actor', 'actor-pc', '-Field', 'system.attributes.hp')
Check 'T32 actor show -Field 复杂对象输出 JSON 而非 @{...}' ($r.Code -eq 0 -and $r.Out -match '"value":\s*20' -and $r.Out -notmatch '@\{') $r.Out

Reset-State
Set-State { param($s)
  $s.tokens += [ordered]@{
    id = 'tok-syn'; name = '召唤灵兽'; actorId = 'actor-pc'; x = 100; y = 100; inCombat = $false;
    syntheticActor = [ordered]@{ id = 'actor-pc'; name = '召唤灵兽'; type = 'npc'; isOwner = $true; system = [ordered]@{ attributes = [ordered]@{ hp = [ordered]@{ value = 9; max = 9; temp = 0 }; ac = [ordered]@{ value = 13 } }; details = [ordered]@{ level = 1; trait = '旧特征' } }; items = @() }
  }
}
$r = Run 'fvtt-pl-actor.ps1' @('-Action', 'set', '-Actor', 'Scene.scene-1.Token.tok-syn.Actor.actor-pc', '-Set', 'system.details.trait=新灵兽特征', '-Apply')
$st = Get-State
$synTok = @($st.tokens | Where-Object { $_.id -eq 'tok-syn' })[0]
Check 'T33 合成棋子 UUID 白名单修改只改合成 token 而不误改世界原型卡' ($r.Code -eq 0 -and $r.Out -match 'PL SET-OK' -and $synTok.syntheticActor.system.details.trait -eq '新灵兽特征' -and $st.actors[0].system.details.trait -ne '新灵兽特征') $r.Out

Reset-State
Set-State { param($s) $s.executeSequence = @('completed', 'rejected') }
$recMulti = [ordered]@{ summary = '二连击'; options = @([ordered]@{ id = 'A'; label = '长剑二连'; executable = $true; ops = @(
  [ordered]@{ actionId = 'a2_slash'; targetTokenIds = @('tok-gob') },
  [ordered]@{ actionId = 'a2_slash'; targetTokenIds = @('tok-gob') }
) }) }
$recMultiFile = Join-Path $root 'rec-multi.json'; Write-Rec $recMultiFile $recMulti
$r = Run 'fvtt-pl-recommend.ps1' @('-File', $recMultiFile); $recMultiId = Get-RecId $r.Out
$r = Run 'fvtt-pl-execute.ps1' @('-RecId', $recMultiId, '-Option', 'A', '-Confirm')
$recMultiData = Get-Content -Raw (Join-Path $ws ".pl-state\pl\recommendations\$recMultiId.json") | ConvertFrom-Json
Check 'T34 多 op 前置已生效而后续 rejected → indeterminate(5) 不误报未生效' ($r.Code -eq 5 -and $r.Out -match 'STOP-INDETERMINATE' -and $r.Out -match '前 1 个 op 已生效' -and $recMultiData.status -eq 'indeterminate') $r.Out

Reset-State
Set-State { param($s) $s.ready = $false }
$r = Run 'fvtt-pl-watch.ps1' @('-BattleId', 'combat-1', '-TimeoutSec', '2', '-IntervalMs', '400')
Check 'T35 页面重载 ready=false 时 watch 不误报 PL_ENDED' ($r.Code -eq 0 -and $r.Out -match 'PL_TIMEOUT' -and $r.Out -notmatch 'PL_ENDED') $r.Out

Reset-State
Set-State { param($s) $s.actors[0].system.attributes.hp.value = 0; $s.openDialogs = @('Reaction') }
$r = Run 'fvtt-pl-recommend.ps1' @('-File', $recGood)
Check 'T36 recommend 在 0HP / 待处理弹窗时输出明确警告' ($r.Code -eq 0 -and $r.Out -match 'PL_WARN_ZERO_HP' -and $r.Out -match 'PL_WARN_DIALOGS') $r.Out

Reset-State
Set-State { param($s)
  $s.tokens += [ordered]@{ id = 'tok-ambush'; name = '伏兵刺客'; actorId = 'npc-goblin'; x = 200; y = 0; hidden = $true; inCombat = $false }
  $gobTok = @($s.tokens | Where-Object { $_.id -eq 'tok-gob' })[0]
  $gobTok['displayBars'] = 50
}
$r = Run 'fvtt-pl-status.ps1' @('-Full')
Check 'T37 防超游：隐藏伏兵完全不可见，非 OBSERVER 敌方只露公开血条百分比且隐藏精确 HP/AC' ($r.Code -eq 0 -and $r.Out -notmatch '伏兵刺客' -and $r.Out -notmatch 'tok-ambush' -and $r.Out -match 'bar=~83%' -and $r.Out -match 'ac=hidden' -and $r.Out -notmatch 'hp=10/12') $r.Out

Reset-State
$r = Run 'fvtt-pl-watch.ps1' @('-BattleId', 'combat-1', '-SkipTurnKey', 'combat-1:2:0:tok-pc', '-TimeoutSec', '2', '-IntervalMs', '400')
Check 'T38 watch -SkipTurnKey 跳过当前已推荐回合（不立刻重触发）' ($r.Code -eq 0 -and $r.Out -match 'PL_TIMEOUT' -and $r.Out -notmatch 'PL_MY_TURN') $r.Out

Reset-State
$inlineJson = (GoodRec | ConvertTo-Json -Depth 15 -Compress)
$r = Run 'fvtt-pl-recommend.ps1' @('-Json', $inlineJson)
$cacheFile = Join-Path $ws '.pl-state\pl\actions-combat-1.json'
Check 'T39 recommend -Json 直传生效并生成按场次隔离的动作缓存' ($r.Code -eq 0 -and (Get-RecId $r.Out) -and (Test-Path -LiteralPath $cacheFile)) $r.Out

Reset-State
Set-State { param($s)
  $s.tokens += [ordered]@{ id = 'tok-gob2'; name = '地精乙'; actorId = 'npc-goblin'; x = 300; y = 0; inCombat = $true; initiative = 5; defeated = $false }
  $s.combat.activeTokenId = 'tok-gob2'
  $s.combat.turn = 2
}
$r = Run 'fvtt-pl-watch.ps1' @('-BattleId', 'combat-1', '-TimeoutSec', '4', '-IntervalMs', '300')
$odKey = if ($r.Out -match 'onDeckKey=([^\s]+)') { $Matches[1] } else { '' }
Check 'T40a 三人以上团战监听到前一位行动 → PL_ON_DECK 提前提醒' ($r.Code -eq 0 -and $r.Out -match 'PL_ON_DECK' -and $r.Out -match 'nextToken=tok-pc' -and $odKey) $r.Out
$r2 = Run 'fvtt-pl-watch.ps1' @('-BattleId', 'combat-1', '-SkipOnDeckKey', $odKey, '-HighDensity', '-TimeoutSec', '2', '-IntervalMs', '300')
Check 'T40b 携带 -SkipOnDeckKey -HighDensity 不重复触发 PL_ON_DECK' ($r2.Code -eq 0 -and $r2.Out -match 'PL_TIMEOUT' -and $r2.Out -notmatch 'PL_ON_DECK') $r2.Out

# ---- summary ----
$pass = @($script:results | Where-Object { $_.Pass }).Count
$fail = @($script:results | Where-Object { -not $_.Pass }).Count
Write-Output ("=== SELFTEST {0} passed, {1} failed, total {2} ===" -f $pass, $fail, $script:results.Count)
if ($fail -gt 0) { exit 1 }
exit 0



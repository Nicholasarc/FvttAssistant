#requires -Version 7
<#
  PL 模式：登记一份战术推荐（只读校验 + 落本地状态，不写 Foundry）。
  用法:
    pwsh -File fvtt-pl-recommend.ps1 -File .tmp\pl-rec.json [-TtlSec 900] [-RefreshActions]
    pwsh -File fvtt-pl-recommend.ps1 -Json '{"summary":"...","options":[...]}' [-TtlSec 900]
  -File 结构:
    {
      "summary": "可选：一句话局势",
      "options": [
        { "id": "A", "label": "长剑攻击地精", "rationale": "为什么", "risk": "风险",
          "executable": true,
          "ops": [ { "actionId": "a2_...", "targetTokenIds": ["<tokenId>"], "input": {} } ] },
        { "id": "B", "label": "后撤到石柱后", "rationale": "...", "risk": "...",
          "executable": false, "manual": "移动 30ft；一键执行不含移动" }
      ]
    }
  规则: 只在当前行动者属于我的回合登记（isOwner；GM 账号下全部可访问）；battleId/round/turnIndex/tokenId 由脚本按实时状态写入；
        executable=true 的每个 actionId 必须属于当前行动者、execution=immediate（模板类需手动），
        目标 token 必须在当前场景。脚本只登记，不执行任何动作。
#>
param(
  [string]$File = '',
  [string]$Json = '',
  [int]$TtlSec = 900,
  [int]$MaxOptions = 6,
  [int]$MaxOps = 8,
  [switch]$RefreshActions
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fvtt-pl-common.ps1')

if (-not $File -and -not $Json) { throw 'PL_REC_INVALID 请提供 -File 或 -Json。' }
if ($File -and $Json) { throw 'PL_REC_INVALID 不能同时传 -File 与 -Json。' }

$live = Invoke-PlDebugEval 'live.js'
if ($live.ready -eq $false) { throw 'FOUNDRY_NOT_READY Foundry 页面尚未 ready；请确认浏览器里的游戏页已就绪。' }
if (-not $live.battleId -or $live.started -ne $true) { throw 'PL_NO_ACTIVE_COMBAT 当前没有进行中的战斗。' }
if ($live.activeIsMine -ne $true) { throw 'PL_NOT_MY_TURN 现在不是您的回合；等 fvtt-pl-watch 唤醒后再推荐。' }
if ($live.round -eq $null -or $live.turnIndex -eq $null) { throw 'PL_BAD_TURN_STATE 缺少 round/turn。' }
$identity = [pscustomobject]@{ userId = $live.userId; name = $live.userName; isGM = ($live.isGM -eq $true) }

$turn = Get-PlTurnContext
if ($turn.ended -or -not $turn.battleId) { throw 'PL_NO_ACTIVE_COMBAT' }
if ([string]$turn.battleId -ne [string]$live.battleId -or [string]$turn.turn.tokenId -ne [string]$live.activeTokenId -or [int]$turn.turn.round -ne [int]$live.round -or [int]$turn.turn.index -ne [int]$live.turnIndex) {
  throw 'PL_TURN_CHANGED 实时回合已变化，请重读 fvtt-pl-status.ps1 后再推荐。'
}
$avail = @($turn.actor.availableActionIds | ForEach-Object { [string]$_ })
$rawText = if ($Json) { $Json } else { Get-Content -Raw -LiteralPath (Resolve-Path -LiteralPath $File).Path }
$raw = $rawText | ConvertFrom-Json -AsHashtable -Depth 30
if ($raw -isnot [System.Collections.IDictionary]) { throw 'PL_REC_INVALID 顶层必须是 JSON 对象。' }
if (-not $raw.Contains('options')) { throw 'PL_REC_INVALID 缺少 options。' }
$rawOptions = @($raw.options)

function Get-ImmediateMap([switch]$ForceRefresh) {
  $bc = Get-PlBattleActionsCached -BattleId ([string]$live.battleId) -MyTokenIds @([string]$live.activeTokenId) -Refresh:$ForceRefresh
  $myCb = @($bc.combatants | Where-Object { [string]$_.tokenId -eq [string]$live.activeTokenId }) | Select-Object -First 1
  $map = @{}
  if ($myCb) {
    foreach ($a in @($myCb.actions)) {
      $ex = [string]$a.input.execution
      if ($a.input.supported -eq $true -and $ex -eq 'immediate') { $map[[string]$a.id] = $a }
    }
  }
  return [pscustomobject]@{ Map = $map; FromCache = $bc.fromCache }
}
$immRes = Get-ImmediateMap -ForceRefresh:$RefreshActions
$immediate = $immRes.Map
# 若命中缓存但某个待推荐的合法 actionId 不在缓存中，自动强刷一次（防止战斗中刚切换装备/法术）
if ($immRes.FromCache) {
  $needRefresh = $false
  foreach ($ro in $rawOptions) {
    if ($ro -is [System.Collections.IDictionary] -and $ro.executable -eq $true -and $ro.Contains('ops')) {
      foreach ($rop in @($ro.ops)) {
        $aidCheck = if ($rop -is [System.Collections.IDictionary] -and $rop.actionId) { [string]$rop.actionId } else { '' }
        if ($aidCheck -and ($avail -contains $aidCheck) -and (-not $immediate.ContainsKey($aidCheck))) { $needRefresh = $true; break }
      }
    }
    if ($needRefresh) { break }
  }
  if ($needRefresh) { $immediate = (Get-ImmediateMap -ForceRefresh).Map }
}

$sceneIds = @($live.sceneTokens | ForEach-Object { [string]$_.tokenId })
$optKeys = @('id', 'label', 'rationale', 'risk', 'executable', 'ops', 'manual')
$opKeys = @('actionId', 'targetTokenIds', 'input')
$inputKeys = @('attackRollMode', 'spellLevel', 'declaredRiders', 'selections', 'allocation', 'targetSpec')

if ($rawOptions.Count -lt 1 -or $rawOptions.Count -gt $MaxOptions) { throw ("PL_REC_INVALID options 数量需在 1..{0}" -f $MaxOptions) }
if ($TtlSec -lt 30 -or $TtlSec -gt 7200) { throw 'PL_BAD_TTL TtlSec 需在 30..7200。' }

$options = @()
$seen = @{}
foreach ($o in $rawOptions) {
  if ($o -isnot [System.Collections.IDictionary]) { throw 'PL_REC_INVALID option 必须是对象。' }
  foreach ($k in $o.Keys) { if ($optKeys -notcontains [string]$k) { throw ("PL_REC_INVALID option 含未知键: {0}" -f $k) } }
  $oid = if ($o.id) { [string]$o.id } else { '' }
  if ($oid -notmatch '^[A-Za-z][A-Za-z0-9_-]{0,15}$') { throw ("PL_REC_INVALID option.id 非法: '{0}'（字母开头，最长16，仅字母数字_-）" -f $oid) }
  if ($seen.ContainsKey($oid)) { throw ("PL_REC_INVALID option.id 重复: {0}" -f $oid) }
  $seen[$oid] = $true
  $label = if ($o.label) { ([string]$o.label).Trim() } else { '' }
  if (-not $label -or $label.Length -gt 200) { throw ("PL_REC_INVALID option {0} 缺少 label 或过长。" -f $oid) }
  $opt = [ordered]@{ id = $oid; label = $label }
  if ($o.Contains('rationale')) { $r = [string]$o.rationale; if ($r.Length -gt 1500) { throw "PL_REC_INVALID option $oid rationale 过长" }; $opt.rationale = $r }
  if ($o.Contains('risk')) { $r = [string]$o.risk; if ($r.Length -gt 1500) { throw "PL_REC_INVALID option $oid risk 过长" }; $opt.risk = $r }
  $exec = $o.Contains('executable') -and ($o.executable -eq $true)
  $opt.executable = $exec
  if (-not $exec) {
    if ($o.Contains('manual')) { $opt.manual = [string]$o.manual }
    $options += $opt
    continue
  }
  if (-not $o.Contains('ops')) { throw ("PL_REC_INVALID option {0} executable=true 但缺少 ops。" -f $oid) }
  $rawOps = @($o.ops)
  if ($rawOps.Count -lt 1 -or $rawOps.Count -gt $MaxOps) { throw ("PL_REC_INVALID option {0} ops 数量需在 1..{1}" -f $oid, $MaxOps) }
  $opsNorm = @()
  $opIdx = 0
  foreach ($op in $rawOps) {
    $opIdx++
    if ($op -isnot [System.Collections.IDictionary]) { throw ("PL_REC_INVALID option {0} op#{1} 必须是对象。" -f $oid, $opIdx) }
    foreach ($k in $op.Keys) { if ($opKeys -notcontains [string]$k) { throw ("PL_REC_INVALID option {0} op#{1} 含未知键: {2}（只支持 actionId/targetTokenIds/input）" -f $oid, $opIdx, $k) } }
    $aid = if ($op.actionId) { [string]$op.actionId } else { '' }
    if (-not $aid) { throw ("PL_REC_INVALID option {0} op#{1} 缺少 actionId。" -f $oid, $opIdx) }
    if ($avail -notcontains $aid) { throw ("PL_REC_INVALID option {0} op#{1} actionId 不属于当前行动者或不可执行: {2}" -f $oid, $opIdx, $aid) }
    if (-not $immediate.ContainsKey($aid)) { throw ("PL_REC_INVALID option {0} op#{1} actionId 不是 execution=immediate（模板/等待人类类不能一键执行）: {2}" -f $oid, $opIdx, $aid) }
    $tids = @()
    if ($op.Contains('targetTokenIds')) {
      if ($op.targetTokenIds -isnot [System.Collections.IEnumerable] -or $op.targetTokenIds -is [string]) { throw ("PL_REC_INVALID option {0} op#{1} targetTokenIds 必须是字符串数组。" -f $oid, $opIdx) }
      $tids = @($op.targetTokenIds | ForEach-Object { [string]$_ })
      if ($tids.Count -gt 30) { throw ("PL_REC_INVALID option {0} op#{1} 目标过多。" -f $oid, $opIdx) }
    }
    foreach ($t in $tids) { if (-not $t -or ($sceneIds -notcontains $t)) { throw ("PL_REC_INVALID option {0} op#{1} 目标 token 不在当前场景: {2}" -f $oid, $opIdx, $t) } }
    $spec = [ordered]@{ actionId = $aid; targetTokenIds = @($tids) }
    if ($op.Contains('input') -and $null -ne $op.input) {
      if ($op.input -isnot [System.Collections.IDictionary]) { throw ("PL_REC_INVALID option {0} op#{1} input 必须是对象。" -f $oid, $opIdx) }
      foreach ($k in $op.input.Keys) { if ($inputKeys -notcontains [string]$k) { throw ("PL_REC_INVALID option {0} op#{1} input 含不支持的键: {2}（允许: {3}）" -f $oid, $opIdx, $k, ($inputKeys -join ',')) } }
      $inputHash = [ordered]@{}
      foreach ($k in $op.input.Keys) { $inputHash[[string]$k] = $op.input[$k] }
      $spec.input = $inputHash
    }
    $opJson = ConvertTo-Json -InputObject $spec -Depth 20 -Compress
    if ($opJson.Length -gt 20000) { throw ("PL_REC_INVALID option {0} op#{1} 过于庞大。" -f $oid, $opIdx) }
    $opsNorm += $spec
  }
  $opt.ops = @($opsNorm)
  $options += $opt
}

$now = Get-Date
$recId = 'r-' + [guid]::NewGuid().ToString('N').Substring(0, 10)
$rec = [ordered]@{
  schema = 'pl.recommend.v1'; recId = $recId; status = 'issued'
  createdAt = $now.ToString('o'); expiresAt = $now.AddSeconds($TtlSec).ToString('o')
  userId = [string]$identity.userId; userName = [string]$identity.name
  battleId = [string]$live.battleId; round = [int]$live.round; turnIndex = [int]$live.turnIndex
  tokenId = [string]$live.activeTokenId; activeName = [string]$live.activeName; actorId = [string]$live.activeActorId
  summary = if ($raw.Contains('summary')) { [string]$raw.summary } else { '' }
  options = @($options)
}
$recDir = Join-Path $script:FvttPlStateDir 'recommendations'
$recPath = Join-Path $recDir ($recId + '.json')
Write-PlJsonFile $recPath $rec
Write-PlJsonFile (Join-Path $script:FvttPlStateDir 'latest.json') $rec

Write-Output ("PL_REC id={0} battle={1} R{2} i{3} token={4} name=`"{5}`" expires={6}" -f $recId, $rec.battleId, $rec.round, $rec.turnIndex, $rec.tokenId, $rec.activeName, $rec.expiresAt)
if ($live.activeHp -and $null -ne $live.activeHp.value -and [int]$live.activeHp.value -le 0) {
  Write-Output ("PL_WARN_ZERO_HP 当前角色 HP={0}，若为玩家角色请优先核对死亡豁免，不要直接一键执行普通动作。" -f $live.activeHp.value)
}
if (@($live.openDialogs).Count -gt 0) {
  Write-Output ("PL_WARN_DIALOGS 页面存在待处理弹窗: {0}" -f ((@($live.openDialogs)) -join ', '))
}
foreach ($o in $options) {
  if ($o.executable) {
    $names = @($o.ops | ForEach-Object { $a = $immediate[$_.actionId]; if ($a) { $a.name } else { $_.actionId } })
    Write-Output ("  OPTION {0} exec=1 label=`"{1}`" ops={2} :: {3}" -f $o.id, $o.label, @($o.ops).Count, ($names -join ' ; '))
  } else {
    $man = if ($o.Contains('manual')) { Format-PlTrunc ([string]$o.manual) 120 } else { '' }
    Write-Output ("  OPTION {0} exec=0 label=`"{1}`" manual=`"{2}`"" -f $o.id, $o.label, $man)
  }
}
Write-Output ("STORE {0}" -f $recPath)
Write-Output ("NEXT 向玩家展示后等待：玩家说「执行 <选项>」（或等价的一次确认）才运行 fvtt-pl-execute.ps1 -RecId {0} -Option <选项> -Confirm" -f $recId)
exit 0

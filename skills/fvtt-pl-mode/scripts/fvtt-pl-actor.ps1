#requires -Version 7
<#
  PL 模式：查看 / 修改自己拥有（isOwner）的 Actor（角色卡）信息。
  严格防越权：
    1) 仅限非 GM 玩家账号（PL_REQUIRES_NON_GM）且 mode=pl；
    2) 只读（show）允许查看自己拥有的卡任意字段；
    3) 写入（set）实行严格白名单（PowerShell 与页面 JS 双重校验）：仅允许传记/外貌/性格/理念/羁绊/缺点/阵营等叙事文本字段与物品描述；
       严禁通过 PL 助手修改 HP/AC/属性/法术位/资源/金钱/等级/状态/效果/伤害/数量等任何数值或规则字段！
    4) 写入默认预演，玩家确认后加 -Apply 才写；写完回读并落本地回执。
#>
param(
  [ValidateSet('list', 'show', 'set')][string]$Action = 'list',
  [string]$Actor = '',
  [string]$Token = '',
  [string]$Item = '',
  [string[]]$Set = @(),
  [string]$PatchFile = '',
  [string]$Field = '',
  [switch]$Apply,
  [switch]$Json
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fvtt-pl-common.ps1')

# 严格写白名单（仅允许非数值的叙事/传记/外貌/物品描述文本；严禁修改任何战斗数值/资源/金钱/等级/状态/效果）
$allowedActorWriteFields = @(
  'system.details.biography.value', 'system.details.biography.public',
  'system.details.appearance', 'system.details.trait', 'system.details.ideal', 'system.details.bond', 'system.details.flaw',
  'system.details.alignment', 'system.details.gender', 'system.details.eyes', 'system.details.height',
  'system.details.faith', 'system.details.hair', 'system.details.skin', 'system.details.age', 'system.details.weight'
)
$allowedItemWriteFields = @('system.description.value')

# 仅用于 show 默认展示的常用字段（读取不限字段，写入严格走上方白名单）。
$commonShowFields = @(
  'name', 'img',
  'system.details.biography.value', 'system.details.biography.public',
  'system.details.appearance', 'system.details.trait', 'system.details.ideal', 'system.details.bond', 'system.details.flaw',
  'system.details.alignment', 'system.details.gender', 'system.details.eyes', 'system.details.height',
  'system.details.faith', 'system.details.hair', 'system.details.skin', 'system.details.age', 'system.details.weight',
  'system.attributes.hp.value', 'system.attributes.hp.max', 'system.attributes.hp.temp', 'system.attributes.inspiration',
  'system.currency.pp', 'system.currency.gp', 'system.currency.ep', 'system.currency.sp', 'system.currency.cp'
)

function ConvertFrom-PlSetString([string]$raw, $existing) {
  $inv = [System.Globalization.CultureInfo]::InvariantCulture
  if ($existing -is [string]) { return $raw }
  if ($existing -is [bool]) {
    $t = $raw.Trim().ToLowerInvariant()
    if ($t -in @('true', '1', 'yes', 'y', 'on')) { return $true }
    if ($t -in @('false', '0', 'no', 'n', 'off')) { return $false }
    throw "PL_BAD_VALUE 布尔字段需要 true/false，收到: $raw"
  }
  if ($existing -is [int] -or $existing -is [long] -or $existing -is [double] -or $existing -is [decimal] -or $existing -is [single]) {
    $t = $raw.Trim()
    $i = [long]0
    if ([long]::TryParse($t, [System.Globalization.NumberStyles]::Integer, $inv, [ref]$i)) {
      if ($i -ge [int]::MinValue -and $i -le [int]::MaxValue) { return [int]$i }
      return $i
    }
    $d = 0.0
    if ([double]::TryParse($t, [System.Globalization.NumberStyles]::Float, $inv, [ref]$d)) { return $d }
    throw "PL_BAD_VALUE 数字字段收到非数字: $raw"
  }
  # 新字段 / 原值为 null / 对象 / 数组：尝试按 JSON 解析（对象、数组、true/false/null、带引号的字符串），否则按字符串。
  $t2 = $raw.Trim()
  if ($t2 -eq '') { return $raw }
  try { return (ConvertFrom-Json -InputObject $t2 -AsHashtable -Depth 30 -ErrorAction Stop) } catch { return $raw }
}
function Format-PlValue($v, [int]$n = 200) {
  if ($null -eq $v) { return 'null' }
  if ($v -is [string]) { return Format-PlTrunc $v $n }
  $j = ConvertTo-Json -InputObject $v -Depth 20 -Compress
  return Format-PlTrunc $j $n
}
function Format-PlFullValue($v) {
  if ($null -eq $v) { return 'null' }
  if ($v -is [string]) { return $v }
  if ($v -is [bool] -or $v -is [int] -or $v -is [long] -or $v -is [double] -or $v -is [decimal] -or $v -is [single]) { return [string]$v }
  return (ConvertTo-Json -InputObject $v -Depth 20)
}
function ConvertTo-PlCanonical($v) {
  # 归一化后比较（对象键排序、数字按 double 归一、数组保序），避免键序/数值类型造成假不一致
  if ($null -eq $v) { return 'null' }
  if ($v -is [string]) { return (ConvertTo-Json -InputObject $v -Compress) }
  if ($v -is [bool]) { return ('b:' + $v) }
  if ($v -is [int] -or $v -is [long] -or $v -is [double] -or $v -is [decimal] -or $v -is [single] -or $v -is [int16] -or $v -is [byte]) {
    $d = [double]$v
    return ('n:' + $d.ToString('R', [System.Globalization.CultureInfo]::InvariantCulture))
  }
  if ($v -is [System.Collections.IDictionary]) {
    $keys = @($v.Keys | ForEach-Object { [string]$_ } | Sort-Object -CaseSensitive)
    $parts = @()
    foreach ($k in $keys) { $parts += ((ConvertTo-Json -InputObject $k -Compress) + ':' + (ConvertTo-PlCanonical $v[$k])) }
    return ('{' + ($parts -join ',') + '}')
  }
  if ($v -is [System.Collections.IEnumerable]) {
    $parts = @()
    foreach ($x in $v) { $parts += (ConvertTo-PlCanonical $x) }
    return ('[' + ($parts -join ',') + ']')
  }
  if ($v -is [psobject]) {
    $props = @($v.PSObject.Properties)
    if ($props.Count -gt 0) {
      $parts = @()
      foreach ($p in ($props | Sort-Object -Property Name -CaseSensitive)) { $parts += ((ConvertTo-Json -InputObject $p.Name -Compress) + ':' + (ConvertTo-PlCanonical $p.Value)) }
      return ('{' + ($parts -join ',') + '}')
    }
  }
  return ('x:' + [string]$v)
}

$identity = Get-PlIdentity

if ($Action -eq 'list') {
  $r = Invoke-PlDebugEval 'actor.js' @{ op = 'list' }
  if ($Json) { $r | ConvertTo-Json -Depth 20; exit 0 }
  $list = @($r.actors)
  $synList = @($r.syntheticTokens)
  if ($list.Count -eq 0 -and $synList.Count -eq 0) { Write-Output ("PL ACTORS none user={0} gm={1}（当前账号没有可访问的 Actor）" -f $r.userName, $(if ($r.isGM) { 'yes' } else { 'no' })); exit 0 }
  Write-Output ("PL ACTORS {0} user={1} gm={2}" -f $list.Count, $r.userName, $(if ($r.isGM) { 'yes' } else { 'no' }))
  foreach ($a in $list) {
    $tmp = if ([int]$a.hp.temp -gt 0) { "+$($a.hp.temp)" } else { '' }
    Write-Output ("  ACTOR [{0}] {1} | type={2} hp={3}/{4}{5} ac={6} lvl={7} items={8}" -f $a.actorId, $a.name, $a.type, $a.hp.value, $a.hp.max, $tmp, $a.ac, $a.level, $a.items)
  }
  if ($synList.Count -gt 0) {
    Write-Output ("PL SYNTHETIC TOKENS {0} (use -Token <tokenId>):" -f $synList.Count)
    foreach ($t in $synList) {
      $tmp = if ([int]$t.hp.temp -gt 0) { "+$($t.hp.temp)" } else { '' }
      Write-Output ("  TOKEN [{0}] {1} | actor={2} type={3} hp={4}/{5}{6} ac={7} items={8}" -f $t.tokenId, $t.name, $t.actorId, $t.type, $t.hp.value, $t.hp.max, $tmp, $t.ac, $t.items)
    }
  }
  exit 0
}

if (-not $Actor -and -not $Token) { throw 'PL_ACTOR_REQUIRED 请用 -Actor 指定 Actor id/精确名，或用 -Token 指定场景中的未链接棋子 tokenId（先 -Action list 看）。' }

# 解析目标：支持世界 Actor（-Actor）以及场景未链接合成 Actor（-Token 或 Scene.*.Token.<tid>.Actor.* UUID）
$resolvedTokenId = $Token.Trim()
$resolvedActorId = $Actor.Trim()
if (-not $resolvedTokenId -and $resolvedActorId -match 'Scene\.[^.]+\.Token\.([A-Za-z0-9_-]+)\.Actor\.') {
  $resolvedTokenId = $Matches[1]
} elseif ($resolvedActorId -match '^Actor\.([A-Za-z0-9_-]+)$') {
  $resolvedActorId = $Matches[1]
}

$listR = Invoke-PlDebugEval 'actor.js' @{ op = 'list' }
$actorObj = $null
$actorId = ''
$tokenId = ''
if ($resolvedTokenId) {
  $synCand = @($listR.syntheticTokens | Where-Object { $_.tokenId -eq $resolvedTokenId })
  if ($synCand.Count -gt 0) {
    $actorObj = $synCand[0]
    $tokenId = [string]$actorObj.tokenId
    $actorId = [string]$actorObj.actorId
  } else {
    # 可能是已链接棋子：仍然把 tokenId 透传给 actor.js 验证 isOwner
    $tokenId = $resolvedTokenId
    $actorObj = [pscustomobject]@{ actorId = ''; name = $resolvedTokenId }
  }
} else {
  $cand = @($listR.actors | Where-Object { $_.actorId -eq $resolvedActorId -or $_.name -eq $Actor })
  if ($cand.Count -eq 0) { throw ("PL_ACTOR_NOT_FOUND_OR_NOT_OWNED 找不到您账号可拥有的 Actor: {0}（用 -Action list 查看；能否访问由 Foundry 权限决定）" -f $Actor) }
  if ($cand.Count -gt 1) { throw ("PL_ACTOR_AMBIGUOUS 名字匹配到多个: {0}；请用 actorId" -f (($cand | ForEach-Object { $_.actorId }) -join ', ')) }
  $actorObj = $cand[0]
  $actorId = [string]$actorObj.actorId
}
$hasItem = [bool]$Item

if ($Action -eq 'show') {
  $paths = @(if ($Field) { $Field } elseif ($hasItem) { @('name', 'system.description.value') } else { $commonShowFields })
  $arg = @{ op = 'show'; actorId = $actorId; paths = $paths }
  if ($tokenId) { $arg.tokenId = $tokenId }
  if ($hasItem) { $arg.itemId = $Item; $arg.itemName = $Item }
  $r = Invoke-PlDebugEval 'actor.js' $arg
  if ($Json) { $r | ConvertTo-Json -Depth 20; exit 0 }
  $tmp = if ([int]$r.hp.temp -gt 0) { "+$($r.hp.temp)" } else { '' }
  $tokPart = if ($r.tokenId) { " token=$($r.tokenId)" } else { '' }
  Write-Output ("PL ACTOR [{0}] {1}{2} | type={3} hp={4}/{5}{6} ac={7} lvl={8}" -f $r.actorId, $r.name, $tokPart, $r.type, $r.hp.value, $r.hp.max, $tmp, $r.ac, $r.level)
  if ($r.item) {
    Write-Output ("PL ITEM [{0}] {1} | type={2} (on {3})" -f $r.item.id, $r.item.name, $r.item.type, $r.name)
    foreach ($p in $paths) {
      $rawVal = $r.values.$p
      if ($Field) { Write-Output ("FIELD {0}:`n{1}" -f $p, (Format-PlFullValue $rawVal)) } else { Write-Output ("  FIELD {0} = `"{1}`"" -f $p, (Format-PlValue $rawVal 240)) }
    }
  } else {
    if ($hasItem) { throw ("PL_ITEM_NOT_FOUND {0}" -f $Item) }
    foreach ($p in $paths) {
      $rawVal = $r.values.$p
      if ($Field) { Write-Output ("FIELD {0}:`n{1}" -f $p, (Format-PlFullValue $rawVal)) } else { Write-Output ("  FIELD {0} = `"{1}`"" -f $p, (Format-PlValue $rawVal 240)) }
    }
    if (-not $Field) {
      Write-Output ("PL ITEMS {0}:" -f @($r.items).Count)
      foreach ($it in @($r.items | Select-Object -First 400)) { Write-Output ("  ITEM [{0}] {1} ({2})" -f $it.id, $it.name, $it.type) }
      if (@($r.items).Count -gt 400) { Write-Output ("  ... 还有 {0} 件未列出" -f (@($r.items).Count - 400)) }
    }
  }
  exit 0
}

# ---- Action = set ----
$patch = [ordered]@{}
$setRaw = [ordered]@{}
if ($PatchFile) {
  if ($Set.Count -gt 0) { throw 'PL_INPUT_CONFLICT 不能同时用 -Set 与 -PatchFile。' }
  $rawPatch = Get-Content -Raw -LiteralPath $PatchFile | ConvertFrom-Json -AsHashtable -Depth 40
  if ($rawPatch -isnot [System.Collections.IDictionary]) { throw 'PL_BAD_PATCH PatchFile 顶层必须是 JSON 对象。' }
  foreach ($k in $rawPatch.Keys) {
    $path = [string]$k
    if (-not $path.Trim()) { throw 'PL_BAD_PATCH 字段路径不能为空。' }
    $patch[$path] = $rawPatch[$k]
  }
} else {
  foreach ($kv in @($Set)) {
    if ($null -eq $kv) { continue }
    $idx = $kv.IndexOf('=')
    if ($idx -lt 1) { throw ("PL_BAD_SET 需要 path=value 形式: {0}" -f $kv) }
    $k = $kv.Substring(0, $idx).Trim(); $v = $kv.Substring($idx + 1)
    if (-not $k) { throw 'PL_BAD_SET 字段路径不能为空。' }
    $setRaw[$k] = $v
  }
}
if ($patch.Count -eq 0 -and $setRaw.Count -eq 0) { throw 'PL_EMPTY_PATCH 没有要改的字段（用 -Set 或 -PatchFile）。' }

$allKeys = @($patch.Keys)
foreach ($k in $setRaw.Keys) { if ($allKeys -notcontains $k) { $allKeys += $k } }

# 严格白名单预校验（PowerShell 侧 + 页面 JS 侧双重拦截；预演阶段即拒绝越权字段）
$allowList = if ($hasItem) { $allowedItemWriteFields } else { $allowedActorWriteFields }
foreach ($k in $allKeys) {
  if ($allowList -cnotcontains $k) {
    throw ("PL_FIELD_NOT_ALLOWED 字段 '{0}' 不在 PL 写白名单内（严禁修改 HP/AC/属性/法术位/资源/金钱/等级/状态/装备数值）。允许字段: {1}" -f $k, ($allowList -join ', '))
  }
}
foreach ($k in @($patch.Keys)) {
  if ($patch[$k] -isnot [string]) { throw ("PL_BAD_VALUE 白名单文本字段 '{0}' 只接受字符串。" -f $k) }
  if ($patch[$k].Length -gt 20000) { throw ("PL_BAD_VALUE 字段 '{0}' 内容过长(>20000)。" -f $k) }
}
foreach ($k in @($setRaw.Keys)) {
  if ($setRaw[$k].Length -gt 20000) { throw ("PL_BAD_VALUE 字段 '{0}' 内容过长(>20000)。" -f $k) }
}

# 先读原值
$showArg = @{ op = 'show'; actorId = $actorId; paths = @($allKeys) }
if ($tokenId) { $showArg.tokenId = $tokenId }
if ($hasItem) { $showArg.itemId = $Item; $showArg.itemName = $Item }
$beforeR = Invoke-PlDebugEval 'actor.js' $showArg
if ($hasItem -and -not $beforeR.item) { throw ("PL_ITEM_NOT_FOUND {0}" -f $Item) }
if (-not $actorId -and $beforeR.actorId) { $actorId = [string]$beforeR.actorId }
$displayName = if ($beforeR.name) { [string]$beforeR.name } else { [string]$actorObj.name }
foreach ($k in $setRaw.Keys) {
  $patch[$k] = [string]$setRaw[$k]
}

$tokTxt = if ($tokenId) { " token=$tokenId" } else { '' }
$targetTxt = if ($beforeR.item) { " item=[" + $beforeR.item.id + "] " + $beforeR.item.name } else { '' }
Write-Output ("PL SET-TARGET actor=[{0}] {1}{2}{3}" -f $actorId, $displayName, $tokTxt, $targetTxt)
foreach ($k in $allKeys) {
  $old = Format-PlValue $beforeR.values.$k 200
  $new = Format-PlValue $patch[$k] 200
  Write-Output ("  DIFF {0}: `"{1}`" -> `"{2}`"" -f $k, $old, $new)
}
if (-not $Apply) {
  Write-Output 'PL SET-DRYRUN 尚未写入。向用户展示以上变更并取得当次确认后，加 -Apply 重跑同一条命令。'
  exit 0
}

$arg = @{ op = 'set'; actorId = $actorId; patch = $patch }
if ($tokenId) { $arg.tokenId = $tokenId }
if ($hasItem) { $arg.itemId = $Item; $arg.itemName = $Item }
$setR = Invoke-PlDebugEval 'actor.js' $arg 60000
if (-not ($setR.ok -eq $true)) { throw 'PL_SET_FAILED' }

$showAfterArg = @{ op = 'show'; actorId = $actorId; paths = @($allKeys) }
if ($tokenId) { $showAfterArg.tokenId = $tokenId }
if ($hasItem) { $showAfterArg.itemId = [string]$setR.itemId; $showAfterArg.itemName = [string]$beforeR.item.name }
$afterR = Invoke-PlDebugEval 'actor.js' $showAfterArg

$mismatch = @()
foreach ($k in $allKeys) {
  $wantJ = ConvertTo-PlCanonical $patch[$k]
  $gotJ = ConvertTo-PlCanonical $afterR.values.$k
  if ($wantJ -cne $gotJ) { $mismatch += ("{0}: want={1} got={2}" -f $k, (Format-PlTrunc $wantJ 100), (Format-PlTrunc $gotJ 100)) }
}
$receipt = [ordered]@{
  kind = 'pl-actor-set'; at = (Get-Date).ToString('o'); userId = $identity.userId; userName = $identity.name; userIsGM = $identity.isGM
  actorId = $actorId; tokenId = if ($tokenId) { $tokenId } else { $null }; actorName = $displayName
  itemId = if ($beforeR.item) { $beforeR.item.id } else { $null }; itemName = if ($beforeR.item) { $beforeR.item.name } else { $null }
  before = $beforeR.values; patch = $patch; after = $afterR.values; verified = ($mismatch.Count -eq 0)
}
$receiptPath = Join-Path (Join-Path $script:FvttPlStateDir 'receipts') ('actor-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 6) + '.json')
Write-PlJsonFile $receiptPath $receipt
if ($mismatch.Count -gt 0) {
  Write-Output ("PL SET-UNVERIFIED 写入后回读不一致（可能被 Foundry 数据模型规整或拒绝）: " + ($mismatch -join '; '))
  Write-Output ("RECEIPT {0}" -f $receiptPath)
  exit 4
}
Write-Output ("PL SET-OK 已写入并回读一致 ({0} 个字段)" -f $allKeys.Count)
Write-Output ("RECEIPT {0}" -f $receiptPath)
exit 0

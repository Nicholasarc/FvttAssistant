#requires -Version 7
<#
  PL 模式：查看 / 修改 Actor（角色卡）信息。
  权限交由 Foundry 账号决定：只对当前账号 isOwner 的 Actor 操作（GM 账号天然拥有全部）；不再维护字段白名单。
  写操作仍默认预演，玩家确认后加 -Apply 才写；写完回读并落本地回执。
  用法:
    pwsh -File fvtt-pl-actor.ps1 -Action list
    pwsh -File fvtt-pl-actor.ps1 -Action show -Actor <actorId|精确名> [-Field <任意路径，如 system.details.biography.value>]
    pwsh -File fvtt-pl-actor.ps1 -Action show -Actor <id> -Item "<物品名|id>" -Field system.description.value
    pwsh -File fvtt-pl-actor.ps1 -Action set -Actor <id> -Set 'system.attributes.hp.value=12'          # 预演；单字段
    pwsh -File fvtt-pl-actor.ps1 -Action set -Actor <id> -PatchFile patch.json -Apply                  # 多字段/复杂值
  说明: -Set 的值按该字段当前值的类型推断（字符串→原样；数字/布尔→解析）；新字段或复杂结构请用 -PatchFile（JSON 原类型）。
        真正能否写由 Foundry 权限与数据模型决定；写入后的回读不一致会报 PL_SET-UNVERIFIED。
#>
param(
  [ValidateSet('list', 'show', 'set')][string]$Action = 'list',
  [string]$Actor = '',
  [string]$Item = '',
  [string[]]$Set = @(),
  [string]$PatchFile = '',
  [string]$Field = '',
  [switch]$Apply,
  [switch]$Json
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fvtt-pl-common.ps1')

# 仅用于 show 默认展示的常用字段（不限制写入）。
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
  if ($list.Count -eq 0) { Write-Output ("PL ACTORS none user={0} gm={1}（当前账号没有可访问的 Actor）" -f $r.userName, $(if ($r.isGM) { 'yes' } else { 'no' })); exit 0 }
  Write-Output ("PL ACTORS {0} user={1} gm={2}" -f $list.Count, $r.userName, $(if ($r.isGM) { 'yes' } else { 'no' }))
  foreach ($a in $list) {
    $tmp = if ([int]$a.hp.temp -gt 0) { "+$($a.hp.temp)" } else { '' }
    Write-Output ("  ACTOR [{0}] {1} | type={2} hp={3}/{4}{5} ac={6} lvl={7} items={8}" -f $a.actorId, $a.name, $a.type, $a.hp.value, $a.hp.max, $tmp, $a.ac, $a.level, $a.items)
  }
  exit 0
}

if (-not $Actor) { throw 'PL_ACTOR_REQUIRED 请用 -Actor 指定 Actor id 或精确名（先 -Action list 看）。' }

# 解析 Actor：精确 id / 精确 name（唯一）/ UUID 尾部 id；只列出当前账号 isOwner 的
$resolvedActorId = $Actor.Trim()
if ($resolvedActorId -match '\.Actor\.([A-Za-z0-9]+)$') { $resolvedActorId = $Matches[1] }
$listR = Invoke-PlDebugEval 'actor.js' @{ op = 'list' }
$cand = @($listR.actors | Where-Object { $_.actorId -eq $resolvedActorId -or $_.name -eq $Actor })
if ($cand.Count -eq 0) { throw ("PL_ACTOR_NOT_FOUND_OR_NOT_OWNED 找不到您账号可拥有的 Actor: {0}（用 -Action list 查看；能否访问由 Foundry 权限决定）" -f $Actor) }
if ($cand.Count -gt 1) { throw ("PL_ACTOR_AMBIGUOUS 名字匹配到多个: {0}；请用 actorId" -f (($cand | ForEach-Object { $_.actorId }) -join ', ')) }
$actorObj = $cand[0]
$actorId = [string]$actorObj.actorId
$hasItem = [bool]$Item

if ($Action -eq 'show') {
  $paths = @(if ($Field) { $Field } elseif ($hasItem) { @('name', 'system.description.value') } else { $commonShowFields })
  $arg = @{ op = 'show'; actorId = $actorId; paths = $paths }
  if ($hasItem) { $arg.itemId = $Item; $arg.itemName = $Item }
  $r = Invoke-PlDebugEval 'actor.js' $arg
  if ($Json) { $r | ConvertTo-Json -Depth 20; exit 0 }
  $tmp = if ([int]$r.hp.temp -gt 0) { "+$($r.hp.temp)" } else { '' }
  Write-Output ("PL ACTOR [{0}] {1} | type={2} hp={3}/{4}{5} ac={6} lvl={7}" -f $r.actorId, $r.name, $r.type, $r.hp.value, $r.hp.max, $tmp, $r.ac, $r.level)
  if ($r.item) {
    Write-Output ("PL ITEM [{0}] {1} | type={2} (on {3})" -f $r.item.id, $r.item.name, $r.item.type, $r.name)
    foreach ($p in $paths) {
      $val = [string]$r.values.$p
      if ($Field) { Write-Output ("FIELD {0}:`n{1}" -f $p, $val) } else { Write-Output ("  FIELD {0} = `"{1}`"" -f $p, (Format-PlTrunc $val 240)) }
    }
  } else {
    if ($hasItem) { throw ("PL_ITEM_NOT_FOUND {0}" -f $Item) }
    foreach ($p in $paths) {
      $val = [string]$r.values.$p
      if ($Field) { Write-Output ("FIELD {0}:`n{1}" -f $p, $val) } else { Write-Output ("  FIELD {0} = `"{1}`"" -f $p, (Format-PlTrunc $val 240)) }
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

# 先读原值（也用于 -Set 的值类型推断）
$showArg = @{ op = 'show'; actorId = $actorId; paths = @($allKeys) }
if ($hasItem) { $showArg.itemId = $Item; $showArg.itemName = $Item }
$beforeR = Invoke-PlDebugEval 'actor.js' $showArg
if ($hasItem -and -not $beforeR.item) { throw ("PL_ITEM_NOT_FOUND {0}" -f $Item) }
foreach ($k in $setRaw.Keys) {
  $patch[$k] = ConvertFrom-PlSetString $setRaw[$k] $beforeR.values.$k
}

$targetTxt = if ($beforeR.item) { " item=[" + $beforeR.item.id + "] " + $beforeR.item.name } else { '' }
Write-Output ("PL SET-TARGET actor=[{0}] {1}{2}" -f $actorId, $actorObj.name, $targetTxt)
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
if ($hasItem) { $arg.itemId = $Item; $arg.itemName = $Item }
$setR = Invoke-PlDebugEval 'actor.js' $arg 60000
if (-not ($setR.ok -eq $true)) { throw 'PL_SET_FAILED' }

$showAfterArg = @{ op = 'show'; actorId = $actorId; paths = @($allKeys) }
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
  actorId = $actorId; actorName = $actorObj.name; itemId = $beforeR.item.id; itemName = $beforeR.item.name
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

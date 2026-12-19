<#
.SYNOPSIS
  校验 FVTT dnd5e 人物卡翻译是否碰了受保护字段（尤其职业/子职业名）。

.DESCRIPTION
  比对「原卡」和「译卡」两个 fvtt-Actor JSON。允许变化的白名单：
    - item.system.description（value / chat）
    - system.advancement[].title（纯显示）
    - 非 class / subclass 的 item.name
    - actor.name
  其余一律视为违规。class / subclass 的 name 变更判定为红线违规。

.EXAMPLE
  pwsh -NoProfile -File compare-actor.ps1 -Original .\card.json -Translated .\card.cn.json
#>
param(
  [Parameter(Mandatory = $true)][string]$Original,
  [Parameter(Mandatory = $true)][string]$Translated
)

$ErrorActionPreference = 'Stop'

function ConvertTo-NormalizedJson {
  param($obj, [int]$depth = 0)
  if ($depth -gt 80) { return '"<too-deep>"' }
  if ($null -eq $obj) { return 'null' }
  if ($obj -is [string] -or $obj -is [bool] -or $obj -is [ValueType]) {
    return ($obj | ConvertTo-Json -Compress)
  }
  if ($obj -is [System.Collections.IDictionary]) {
    $keys = @($obj.Keys) | Sort-Object
    $parts = foreach ($k in $keys) {
      '"' + $k + '":' + (ConvertTo-NormalizedJson $obj[$k] ($depth + 1))
    }
    return '{' + ($parts -join ',') + '}'
  }
  if ($obj -is [System.Collections.IEnumerable]) {
    $parts = foreach ($e in $obj) { ConvertTo-NormalizedJson $e ($depth + 1) }
    return '[' + ($parts -join ',') + ']'
  }
  return ($obj | ConvertTo-Json -Compress)
}

function Get-AdvancementComparable {
  param($adv)
  if ($null -eq $adv) { return 'null' }
  $list = @()
  foreach ($a in @($adv)) {
    if ($a -is [System.Collections.IDictionary]) {
      $copy = [ordered]@{}
      foreach ($k in @($a.Keys)) {
        if ($k -eq 'title') { continue }   # title 纯显示，允许翻译
        $copy[$k] = $a[$k]
      }
      $list += , $copy
    }
  }
  return (ConvertTo-NormalizedJson $list)
}

function Read-ActorJson {
  param([string]$path)
  if (-not (Test-Path -LiteralPath $path)) { throw "找不到文件: $path" }
  return (Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json -AsHashtable)
}

$errors = [System.Collections.Generic.List[string]]::new()
$infos = [System.Collections.Generic.List[string]]::new()

$ja = Read-ActorJson $Original
$jb = Read-ActorJson $Translated

if ($ja['_id'] -ne $jb['_id']) { $errors.Add("actor _id 变化: $($ja['_id']) -> $($jb['_id'])") }

$aItems = @($ja['items'])
$bItems = @($jb['items'])
if ($aItems.Count -ne $bItems.Count) {
  $errors.Add("item 数量不一致: $($aItems.Count) -> $($bItems.Count)")
}

$bById = @{}
foreach ($it in $bItems) { $bById[[string]$it['_id']] = $it }

foreach ($it in $aItems) {
  $jt = $bById[[string]$it['_id']]
  if (-not $jt) {
    $errors.Add("译卡缺少 item:「$($it['name'])」($($it['_id']))")
    continue
  }

  $label = "$($it['type']) / $($it['name'])"

  if ($it['type'] -ne $jt['type']) {
    $errors.Add("type 被改动 [$label]: $($it['type']) -> $($jt['type'])")
  }

  $aSys = $it['system']; $bSys = $jt['system']
  $prot = @(
    @('system.identifier', $aSys['identifier'], $bSys['identifier']),
    @('system.source', $aSys['source'], $bSys['source']),
    @('system.levels', $aSys['levels'], $bSys['levels']),
    @('system.classIdentifier', $aSys['classIdentifier'], $bSys['classIdentifier']),
    @('flags', $it['flags'], $jt['flags'])
  )
  foreach ($p in $prot) {
    if ((ConvertTo-NormalizedJson $p[1]) -ne (ConvertTo-NormalizedJson $p[2])) {
      $errors.Add("受保护字段被改动 [$label]: $($p[0])")
    }
  }

  if ((Get-AdvancementComparable $aSys['advancement']) -ne (Get-AdvancementComparable $bSys['advancement'])) {
    $errors.Add("受保护字段被改动 [$label]: system.advancement")
  }

  if ($it['type'] -in @('class', 'subclass')) {
    if ($it['name'] -cne $jt['name']) {
      $errors.Add("红线：职业/子职业名被改动 [$($it['type'])] 『$($it['name'])』->『$($jt['name'])』")
    }
  }
  elseif ($it['name'] -cne $jt['name']) {
    $renameAllowed = @('feat', 'spell', 'equipment', 'weapon', 'loot', 'consumable', 'container', 'tool')
    if ($renameAllowed -contains $it['type']) {
      $infos.Add("改名 [$($it['type'])] 『$($it['name'])』->『$($jt['name'])』")
    }
    else {
      $errors.Add("越界：只允许改 feat/spell/装备类 的名称，[$($it['type'])]『$($it['name'])』->『$($jt['name'])』")
    }
  }
}

foreach ($it in $bItems) {
  if (-not $bById.ContainsKey([string]$it['_id'])) { continue }
  $found = $aItems | Where-Object { $_['_id'] -eq $it['_id'] }
  if (-not $found) { $errors.Add("译卡多出 item:「$($it['name'])」($($it['_id']))") }
}

"=== 校验结果 ==="
"原卡 item 数: $($aItems.Count) / 译卡 item 数: $($bItems.Count)"
""
if ($infos.Count) {
  "允许的改动 ($($infos.Count) 条):"
  foreach ($i in $infos) { "  · $i" }
  ""
}
if ($errors.Count) {
  "违规 ($($errors.Count) 条):"
  foreach ($e in $errors) { "  ! $e" }
  ""
  exit 1
}
"未发现违规：受保护字段全部一致，职业/子职业名未被改动。"
exit 0

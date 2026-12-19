#requires -Version 7
<#
  use-action 的静默包装：捕获完整收据到 .tmp\last-use-action.json，stdout 只打印一行摘要。
  用法: fvtt-use-action.ps1 -ArgsFile .tmp\use-bite.json
  ArgsFile JSON: { sourceTokenId, itemId, activityId, targetTokenIds: [...] }
  输出: USE <item> -> <status> | dmg: ... | <token> hp a->b temp c->d add:[...] | ELSE: USE FAIL <code>: <message>
#>
param([Parameter(Mandatory = $true)][string]$ArgsFile)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8
. (Join-Path $PSScriptRoot '..\..\fvtt-deputy-dm\scripts\deputy-common.ps1')
$common = $script:DeputyCommonCli
$resolved = (Resolve-Path -LiteralPath $ArgsFile).Path
$receipt = Join-Path $script:DeputyTmp 'last-use-action.json'

$raw = & arcanedesk-cli @common use-action --json "@$resolved" --timeout 120000 2>&1 | Out-String
Set-Content -LiteralPath $receipt -Value $raw -Encoding utf8
$i = $raw.IndexOf('{'); $j = $raw.LastIndexOf('}')
if ($i -lt 0 -or $j -lt $i) { Write-Output 'USE FAIL non-JSON (raw saved to stateDir/last-use-action.json)'; exit 1 }
$r = $raw.Substring($i, $j - $i + 1) | ConvertFrom-Json
if (-not $r.ok) { Write-Output ("USE FAIL {0}: {1}" -f $r.error.code, $r.error.message); exit 1 }
$d = $r.data
$item = if ($d.item) { $d.item.name } else { '?' }
$dmg = @()
foreach ($x in @($d.damageRolled)) { if ($x) { $dmg += ("{0}={1}" -f $x.formula, $x.total) } }
$parts = @()
foreach ($x in @($d.tokenDiffs)) {
  if (-not $x) { continue }
  $s = "{0} hp {1}->{2}" -f $x.name, $x.hpBefore, $x.hpAfter
  if ([int]$x.tempHpBefore -ne 0 -or [int]$x.tempHpAfter -ne 0) { $s += " temp {0}->{1}" -f $x.tempHpBefore, $x.tempHpAfter }
  if (@($x.statusesAdded).Count -gt 0) { $s += " +[" + (@($x.statusesAdded) -join ',') + "]" }
  if (@($x.statusesRemoved).Count -gt 0) { $s += " -[" + (@($x.statusesRemoved) -join ',') + "]" }
  $parts += $s
}
$line = "USE {0} -> {1}" -f $item, $d.status
if ($dmg.Count -gt 0) { $line += " | dmg: " + ($dmg -join ', ') }
if ($parts.Count -gt 0) { $line += " | " + ($parts -join '; ') }
Write-Output $line


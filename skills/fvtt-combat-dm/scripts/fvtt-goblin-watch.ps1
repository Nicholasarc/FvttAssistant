#requires -Version 7
<#
  只读监听：轮询 turn-context，直到当前回合轮到指定 token 之一、战斗结束、战斗变化或超时。
  配合 DSH 后台任务使用：后台 job 结束时本会话会被唤醒，再去读最新状态并行动。
  用法: pwsh -File .\fvtt-goblin-watch.ps1 -BattleId XXX -MyTokenIds id1,id2,id3 -TimeoutSec 1800 -IntervalMs 2000
  退出码恒 0（除致命参数错误），输出一行 WATCH_xxx 说明原因。
#>
param(
  [Parameter(Mandatory = $true)][string]$BattleId,
  [Parameter(Mandatory = $true)][string[]]$MyTokenIds,
  [int]$TimeoutSec = 1800,
  [int]$IntervalMs = 2000
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8
. (Join-Path $PSScriptRoot '..\..\fvtt-deputy-dm\scripts\deputy-common.ps1')
$common = $script:DeputyCommonCli

$deadline = (Get-Date).AddSeconds($TimeoutSec)
$errCount = 0
while ((Get-Date) -lt $deadline) {
  try {
    $raw = & arcanedesk-cli @common turn-context 2>&1 | Out-String
    $i = $raw.IndexOf('{'); $j = $raw.LastIndexOf('}')
    if ($i -lt 0 -or $j -lt $i) { throw "non-json: $($raw.Substring(0, [Math]::Min(200, $raw.Length)))" }
    $json = $raw.Substring($i, $j - $i + 1) | ConvertFrom-Json
    if ($json.PSObject.Properties.Name -contains 'ok') {
      if (-not $json.ok) { throw "cli not ok: $($json.error.code)" }
      $d = $json.data
    } else {
      $d = $json
    }
    if ($d.battleId -ne $BattleId) { Write-Output ("WATCH_BATTLE_CHANGED active={0} ended={1}" -f $d.battleId, $d.ended); exit 0 }
    if ($d.ended) { Write-Output ("WATCH_ENDED battle={0}" -f $BattleId); exit 0 }
    $tid = [string]$d.turn.tokenId
    if ($tid -and ($MyTokenIds -contains $tid)) {
      Write-Output ("WATCH_GOBLIN round={0} index={1} token={2} name={3}" -f $d.turn.round, $d.turn.index, $tid, $d.turn.name)
      exit 0
    }
    $errCount = 0
  } catch {
    $errCount++
    if ($errCount -ge 10) { Write-Output ("WATCH_ERROR {0}" -f $_.Exception.Message); exit 1 }
  }
  Start-Sleep -Milliseconds $IntervalMs
}
Write-Output 'WATCH_TIMEOUT'
exit 0

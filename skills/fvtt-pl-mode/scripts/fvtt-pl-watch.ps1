#requires -Version 7
<#
  PL 模式只读监听：等「轮到我拥有的 token」时退出，用来挂后台 job 唤醒会话。
  只监听「当前行动者是我拥有的 token」时退出，不执行任何动作。任何账号都能跑（按 Foundry 的 isOwner 语义）。
  用法: pwsh -File fvtt-pl-watch.ps1 [-BattleId <id>] [-TimeoutSec 1800] [-IntervalMs 3000]
  输出（一行，退出码 0 = 正常事件/超时）：
    PL_MY_TURN round= index= token= name=
    PL_ENDED battle=<id>                 仅 -BattleId 时：该战斗已结束/清除
    PL_BATTLE_CHANGED active=<id>        仅 -BattleId 时：活动战斗换成了别的
    PL_TIMEOUT
    PL_WATCH_ERROR ...                   连续错误过多（exit 1）
#>
param(
  [string]$BattleId = '',
  [int]$TimeoutSec = 1800,
  [int]$IntervalMs = 3000
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fvtt-pl-common.ps1')

$deadline = (Get-Date).AddSeconds($TimeoutSec)
$errCount = 0
while ((Get-Date) -lt $deadline) {
  try {
    $d = Invoke-PlDebugEval 'watch.js' $null 20000
    if ($BattleId) {
      if (-not $d.battleId) { Write-Output ("PL_ENDED battle={0}" -f $BattleId); exit 0 }
      if ([string]$d.battleId -ne $BattleId) { Write-Output ("PL_BATTLE_CHANGED active={0} expected={1}" -f $d.battleId, $BattleId); exit 0 }
      if (-not $d.started) { Start-Sleep -Milliseconds $IntervalMs; continue }
    } else {
      if (-not $d.battleId -or -not $d.started) { $errCount = 0; Start-Sleep -Milliseconds $IntervalMs; continue }
    }
    if ($d.mine -eq $true -and $d.tokenId) {
      Write-Output ("PL_MY_TURN round={0} index={1} token={2} name={3}" -f $d.round, $d.index, $d.tokenId, $d.name)
      exit 0
    }
    $errCount = 0
  } catch {
    $errCount++
    if ($errCount -ge 10) { Write-Output ("PL_WATCH_ERROR " + $_.Exception.Message); exit 1 }
  }
  Start-Sleep -Milliseconds $IntervalMs
}
Write-Output 'PL_TIMEOUT'
exit 0

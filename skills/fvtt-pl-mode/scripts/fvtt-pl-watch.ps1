#requires -Version 7
<#
  PL 模式只读事件驱动监听：
    - 优先在 Foundry 页面内挂 Hooks.on('updateCombat'/'deleteCombat'/'createCombat')，轮到你时毫秒级唤醒，
      空闲期每 45 秒一次心跳续租（等 30 分钟仅 ~40 次 CLI 往返，省 96%+ 进程开销）；
    - 多人团战（>=3 名参战者）监听到「前一位正在行动、下一位就轮到我」时，会在 Foundry 画面弹提示并输出 PL_ON_DECK，
      方便提醒玩家「快该你了」并切入 -HighDensity（5 秒高频保底心跳 + 事件实时监听）精准迎接你的回合；
    - 离线测试/无 Hooks 环境自动降级为 IntervalMs 轮询。
  用法:
    pwsh -File fvtt-pl-watch.ps1 [-BattleId <id>] [-SkipTurnKey <b:r:i:tok>] [-SkipOnDeckKey <b:r:i:tok>] [-HighDensity] [-NoOnDeck] [-TimeoutSec 3600]
  输出（一行，退出码 0 = 正常事件/超时；1 = 拒绝/错误）：
    PL_MY_TURN round= index= token= name=
    PL_ON_DECK round= index= current= nextToken= nextName= onDeckKey=
    PL_ENDED battle=<id>                 仅 -BattleId 时：该战斗已结束/清除
    PL_BATTLE_CHANGED active=<id>        仅 -BattleId 时：活动战斗换成了别的
    PL_TIMEOUT
    PL_WATCH_REFUSED ...                 GM 账号被拒绝（exit 1）
    PL_WATCH_ERROR ...                   连续错误过多（exit 1）
#>
param(
  [string]$BattleId = '',
  [string]$SkipTurnKey = '',
  [string]$SkipOnDeckKey = '',
  [switch]$HighDensity,
  [switch]$NoOnDeck,
  [switch]$NoToast,
  [switch]$NoPopup,
  [int]$TimeoutSec = 3600,
  [int]$IntervalMs = 1500,
  [int]$ChunkMs = 45000
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fvtt-pl-common.ps1')

function Send-PlDesktopPopup([string]$Kind, [string]$Tag, [string]$Title, [string]$Body, [int]$DurationMs = 8000) {
  if ($NoPopup -or $env:FVTT_PL_NO_POPUP -eq '1') { return }
  $notifyScript = Join-Path $PSScriptRoot 'fvtt-pl-notify.ps1'
  if (-not (Test-Path -LiteralPath $notifyScript)) { return }
  try {
    $tB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Title))
    $bB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Body))
    $gB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Tag))
    $pwshExe = (Get-Process -Id $PID).Path
    if (-not $pwshExe) { $pwshExe = 'pwsh.exe' }
    Start-Process -WindowStyle Hidden -FilePath $pwshExe -ArgumentList @(
      '-NoProfile', '-STA', '-File', $notifyScript,
      '-TitleB64', $tB64, '-BodyB64', $bB64, '-TagB64', $gB64,
      '-Kind', $Kind, '-DurationMs', "$DurationMs"
    ) | Out-Null
  } catch { }
}

$hasDeadline = ($TimeoutSec -gt 0)
$deadline = if ($hasDeadline) { (Get-Date).AddSeconds($TimeoutSec) } else { [datetime]::MaxValue }
$effectiveChunkMs = if ($HighDensity) { [Math]::Min($ChunkMs, 5000) } else { $ChunkMs }
if ($effectiveChunkMs -lt 500) { $effectiveChunkMs = 500 }

$errCount = 0
$pendingSkip = $SkipTurnKey
$pendingOnDeckSkip = $SkipOnDeckKey

while ((Get-Date) -lt $deadline) {
  try {
    $remainMs = if ($hasDeadline) { [int][Math]::Floor(($deadline - (Get-Date)).TotalMilliseconds) } else { $effectiveChunkMs }
    if ($hasDeadline -and $remainMs -le 0) { break }
    $waitThis = [Math]::Min($effectiveChunkMs, [Math]::Max(500, $remainMs))
    $evalTimeout = [Math]::Max(20000, $waitThis + 25000)

    $argObj = @{
      battleId      = $BattleId
      skipTurnKey   = $pendingSkip
      skipOnDeckKey = $pendingOnDeckSkip
      waitMs        = $waitThis
      enableOnDeck  = (-not $NoOnDeck)
      notifyToast   = (-not $NoToast)
    }
    $d = Invoke-PlDebugEval 'watch.js' $argObj $evalTimeout
    if ($null -ne $d.skipTurnKey) { $pendingSkip = [string]$d.skipTurnKey }

    switch ([string]$d.event) {
      'not_ready' {
        Start-Sleep -Milliseconds ([Math]::Min($IntervalMs, 2000))
        continue
      }
      'ended' {
        Write-Output ("PL_ENDED battle={0}" -f $BattleId)
        exit 0
      }
      'battle_changed' {
        Write-Output ("PL_BATTLE_CHANGED active={0} expected={1}" -f $d.battleId, $BattleId)
        exit 0
      }
      'my_turn' {
        $who = if ($d.name) { [string]$d.name } else { '你的角色' }
        Send-PlDesktopPopup -Kind 'my_turn' -Tag 'FVTT 助手 · 你的回合' -Title ("轮到 {0} 行动了！" -f $who) -Body ("第 {0} 轮已轮到你，查看助手建议或直接出手" -f $d.round) -DurationMs 8000
        Write-Output ("PL_MY_TURN round={0} index={1} token={2} name={3}" -f $d.round, $d.index, $d.tokenId, $d.name)
        exit 0
      }
      'on_deck' {
        $who = if ($d.nextName) { [string]$d.nextName } else { '你的角色' }
        $cur = if ($d.name) { [string]$d.name } else { '前一位' }
        Send-PlDesktopPopup -Kind 'on_deck' -Tag 'FVTT 助手 · 预备提醒' -Title ("即将轮到 {0} 行动" -f $who) -Body ("{0} 正在操作，准备出手（点卡片可关闭）" -f $cur) -DurationMs 8000
        Write-Output ("PL_ON_DECK round={0} index={1} current={2} nextToken={3} nextName={4} onDeckKey={5}" -f $d.round, $d.index, $d.name, $d.nextTokenId, $d.nextName, $d.onDeckKey)
        exit 0
      }
      'keepalive' {
        # 事件驱动 45s 心跳续租：无须额外 sleep，直接进入下一轮事件窗口
        $errCount = 0
        continue
      }
      default {
        # 兼容无 Hooks 环境（如离线 mock）的短轮询降级
        $errCount = 0
        Start-Sleep -Milliseconds $IntervalMs
      }
    }
  } catch {
    if ($_.Exception.Message -match 'PL_REQUIRES_NON_GM') {
      Write-Output ("PL_WATCH_REFUSED " + $_.Exception.Message)
      exit 1
    }
    $errCount++
    if ($errCount -ge 15) {
      Write-Output ("PL_WATCH_ERROR " + $_.Exception.Message)
      exit 1
    }
    Start-Sleep -Milliseconds ([Math]::Min([Math]::Max($IntervalMs, 1500), 3000))
  }
}
Write-Output 'PL_TIMEOUT'
exit 0

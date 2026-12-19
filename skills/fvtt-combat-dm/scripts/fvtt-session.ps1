#requires -Version 7
<#
  FVTT 战斗会话管理与事件观察器（GM/副 DM 侧）：
    -Mode Audit      只读体检：world/sceneId/encounters/dialogs/checks（缺伤害公式/缺伤害类型/集群战术/零血/链接原卡；只报不改）
    -Mode Snapshot   保存当前场次/参战名单摘要到 <ledgerDir>\<battleId|preflight>\Snapshot-*.json
    -Mode Options    只读目标初筛：按中心距离排序敌人、倒地队友、集群战术候选
    -Mode Start      新建并启动 Combat（需 -WorldId -SceneId -TokenIds -Apply；遇旧遭遇拒绝；-RequireUnlinked 仅沙盒用）
    -Mode Watch      挂载页面端 Hooks 观察器（每场一次；缓存最多 1500 条事件）
    -Mode Collect    分页采集观察器事件到 <ledgerDir>\<battleId>\events.jsonl（幂等去重、带文件锁）
    -Mode Stop       采集剩余事件并卸载观察器（不删除 Combat）
    -Mode Finish     采集剩余事件、保存终局摘要并删除指定 Combat（需 -Apply；保留 token 与聊天）
    -Mode Report     离线从 events.jsonl 生成 summary.json（与旧 ledger.json 隔离）
    -Mode Reset      仅无遭遇时把指定独立玩家棋子（unlinked character）还原为原卡（需 -Apply；会丢弃该棋子独有数据）
#>
[CmdletBinding()]
param(
  [ValidateSet('Audit', 'Options', 'Reset', 'Snapshot', 'Start', 'Watch', 'Collect', 'Stop', 'Report', 'Finish')][string]$Mode = 'Audit',
  [ValidatePattern('^[A-Za-z0-9_-]+$')][string]$BattleId,
  [string[]]$TokenIds,
  [string]$WorldId,
  [string]$SceneId,
  [switch]$Apply,
  [switch]$RequireUnlinked
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\..\fvtt-deputy-dm\scripts\deputy-common.ps1')
$script:DeputyWithLib = $false

if ($Mode -notin 'Audit', 'Snapshot', 'Start', 'Reset' -and -not $BattleId) { throw 'Specify -BattleId' }
if ($Mode -in 'Start', 'Finish', 'Reset' -and -not $Apply) { throw 'Review Audit and confirm before -Apply' }
if ($TokenIds -and $Mode -notin 'Start', 'Audit', 'Snapshot', 'Reset') { throw 'Unexpected token selection' }
if ($Mode -in 'Start', 'Reset' -and $BattleId) { throw 'Start and Reset use token IDs only' }
if ($RequireUnlinked -and $Mode -ne 'Start') { throw '-RequireUnlinked is only valid with -Mode Start' }

$body = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'session.js') -Raw
function Invoke-SessionRequest($op) {
  $inputJson = ConvertTo-Json -InputObject $op -Compress -Depth 8
  Invoke-DeputyJs ($body + "`nreturn await session(" + $inputJson + ");")
}

$parsedIds = @($TokenIds | Where-Object { $_ } | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$q = @{
  mode            = $Mode
  battle          = $BattleId
  ids             = $parsedIds
  world           = $WorldId
  scene           = $SceneId
  apply           = [bool]$Apply
  requireUnlinked = [bool]$RequireUnlinked
}

if ($Mode -in 'Audit', 'Options', 'Reset', 'Snapshot', 'Start', 'Watch') {
  $r = Invoke-SessionRequest $q
  if ($Mode -in 'Snapshot', 'Watch') {
    $key = if ($r.battle) { [string]$r.battle } else { 'preflight' }
    if ($key -notmatch '^[a-zA-Z0-9_-]+$') { throw 'Invalid key' }
    $dir = Join-Path $script:DeputyLedgerDir $key
    [IO.Directory]::CreateDirectory($dir) | Out-Null
    $r | ConvertTo-Json -Depth 15 | Set-Content -LiteralPath (Join-Path $dir ("$Mode-" + [guid]::NewGuid().ToString('N') + '.json')) -Encoding utf8
  }
  $r | ConvertTo-Json -Depth 15
  exit 0
}

$dir = Join-Path $script:DeputyLedgerDir $BattleId
[IO.Directory]::CreateDirectory($dir) | Out-Null
$journal = Join-Path $dir 'events.jsonl'
$lock = [IO.File]::Open((Join-Path $dir 'session.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
try {
  $rows = @(if (Test-Path -LiteralPath $journal) {
    Get-Content -LiteralPath $journal -Encoding utf8 | Where-Object { $_.Trim() } | ForEach-Object { $_ | ConvertFrom-Json -Depth 15 }
  })

  if ($Mode -eq 'Report') {
    $stats = [ordered]@{}
    foreach ($e in $rows) {
      if (-not $e.token) { continue }
      $tk = [string]$e.token
      if (-not $stats.Contains($tk)) {
        $stats[$tk] = [ordered]@{ token = $tk; name = $null; workflows = 0; hpLost = 0; hpGained = 0; changes = 0 }
      }
      $v = $stats[$tk]
      if ($e.type -eq 'workflow') { $v.workflows++ }
      if ($e.type -eq 'change') {
        $v.changes++
        if ($e.delta -and $e.delta.hp) {
          $diff = [double]$e.delta.hp[1] - [double]$e.delta.hp[0]
          if ($diff -lt 0) { $v.hpLost -= $diff } else { $v.hpGained += $diff }
        }
      }
    }
    $ledgerPath = Join-Path $dir 'ledger.json'
    $legacy = if (Test-Path -LiteralPath $ledgerPath) { @((Get-Content -LiteralPath $ledgerPath -Raw | ConvertFrom-Json -Depth 40).events).Count } else { 0 }
    $names = @{}
    foreach ($pattern in @('Watch-*.json', 'Snapshot-*.json', 'final-*.json')) {
      foreach ($file in @(Get-ChildItem -LiteralPath $dir -Filter $pattern -ErrorAction SilentlyContinue)) {
        $doc = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json -Depth 15
        foreach ($t in @($doc.roster)) { if ($t.id -and $t.name) { $names[[string]$t.id] = [string]$t.name } }
      }
    }
    foreach ($v in $stats.Values) { $v.name = $names[$v.token] }
    $report = [ordered]@{
      battle              = $BattleId
      observedEvents      = $rows.Count
      legacyLedgerEntries = $legacy
      warnings            = @($rows | Where-Object { $_.dirty -or $_.lost } | Select-Object run, lost, dirty -Unique)
      tokens              = @($stats.Values)
      note                = '观察期内的净生命变化。旧账本另列，未归因的变动不计为输出。'
    }
    $report | ConvertTo-Json -Depth 12 | Tee-Object -FilePath (Join-Path $dir 'summary.json')
    return
  }

  if (-not $WorldId -or -not $SceneId) { throw 'Specify -WorldId and -SceneId from Audit' }

  if ($Mode -in 'Collect', 'Stop', 'Finish') {
    $watching = $true
    $snapshot = $null
    if ($Mode -eq 'Finish') {
      $snapshot = Invoke-SessionRequest @{ mode = 'Snapshot'; battle = $BattleId }
      if ($snapshot.world -cne $WorldId -or $snapshot.sceneId -cne $SceneId) { throw 'World or scene mismatch' }
      $watching = ($snapshot.watching -ceq $BattleId)
    }
    if ($watching) {
      if ($rows.Count -gt 0) {
        $q.run = [string]$rows[-1].run
        $q.cursor = [long]$rows[-1].seq
      } else {
        $q.run = $null
        $q.cursor = [long]0
      }
      $chunk = $null
      for ($page = 0; $page -lt 40; $page++) {
        $q.mode = 'Collect'
        $q.pageSize = 60
        $chunk = Invoke-SessionRequest $q
        if ($chunk.run -cne $q.run) { $q.cursor = [long]0; $q.run = [string]$chunk.run }
        foreach ($e in @($chunk.events)) {
          if ([long]$e.seq -le $q.cursor) { throw 'Invalid cursor' }
          $e | Add-Member -NotePropertyMembers @{ run = $chunk.run; lost = $chunk.lost; dirty = $chunk.dirty } -Force
          $line = $e | ConvertTo-Json -Depth 15 -Compress
          Add-Content -LiteralPath $journal -Value $line -Encoding utf8
          $q.cursor = [long]$e.seq
        }
        if ($q.cursor -eq [long]$chunk.latest) { break }
      }
      if ($q.cursor -ne [long]$chunk.latest) { throw 'Pending events, collect again' }
      if ($chunk.dirty -or $chunk.lost) { Write-Warning 'Observation gap. Check roster and chat.' }
      if ($Mode -eq 'Collect') { $chunk | Select-Object battle, run, latest, lost, dirty | ConvertTo-Json; return }
      $q.mode = 'Stop'
      $stopped = Invoke-SessionRequest $q
      if (-not $stopped.stopped) { throw 'Observer not stopped' }
      if ($Mode -eq 'Stop') { $stopped | ConvertTo-Json; return }
    }
    $snapshot | ConvertTo-Json -Depth 15 | Set-Content -LiteralPath (Join-Path $dir ('final-' + [guid]::NewGuid().ToString('N') + '.json')) -Encoding utf8
    $q.mode = 'Finish'
    [string[]]$members = @($snapshot.roster | ForEach-Object { [string]$_.id })
    [Array]::Sort($members, [StringComparer]::Ordinal)
    $q.members = $members -join ','
    $q.round = $snapshot.round
    $q.turn = $snapshot.turn
    Invoke-SessionRequest $q | ConvertTo-Json
  }
} finally {
  $lock.Dispose()
}

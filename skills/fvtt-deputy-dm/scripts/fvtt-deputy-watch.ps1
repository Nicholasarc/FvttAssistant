#requires -Version 7
<#
  副 DM 只读监听器（后台 job 用）：轮询当前战斗与新的 midi-qol 攻击/伤害消息。
  退出并输出 WATCH_... 唤醒会话的条件：
    WATCH_MY_TURN      轮到 MyTokenIds 中的某个 token
    WATCH_TRIGGER      新的 midi-qol 攻击/伤害消息影响到 MyTokenIds（反应窗口，例如 Hellish Rebuke / Shield 的触发）
    WATCH_ENDED        战斗被清除/结束
    WATCH_BATTLE_CHANGED 活动战斗不是 BattleId
    WATCH_TIMEOUT      超时
  用法: pwsh -File fvtt-deputy-watch.ps1 -BattleId XXX -MyTokenIds id1,id2 -TimeoutSec 1800 -IntervalMs 2500
#>
param(
  [Parameter(Mandatory = $true)][string]$BattleId,
  [string[]]$MyTokenIds = @(),
  [int]$TimeoutSec = 1800,
  [int]$IntervalMs = 2500
)
. (Join-Path $PSScriptRoot 'deputy-common.ps1')
$common = $script:DeputyCommonCli
$MyTokenIds = @($MyTokenIds | ForEach-Object { $_ -split ',' } | Where-Object { $_ })

$myJson = ConvertTo-Json -InputObject @($MyTokenIds) -Compress
if ($MyTokenIds.Count -eq 1) { $myJson = '["' + $MyTokenIds[0] + '"]' }
$lastTs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$js = @'
const c = game.combat;
const out = { battleId: c?.id ?? null, ended: !c || !c.started, round: c?.round ?? null, index: c?.turn ?? null, name: c?.combatant?.name ?? null, tokenId: c?.combatant?.tokenId ?? null, hits: [], now: Date.now() };
if (c) {
  const my = __MY__;
  for (const m of game.messages.contents.slice(-40)) {
    const ts = m.timestamp || 0;
    if (ts <= arg.lastTs) continue;
    const f = m.flags?.["midi-qol"]; if (!f) continue;
    const mt = f.messageType; if (!mt) continue;
    const tgt = [];
    const push = v => { if (Array.isArray(v)) for (const x of v) tgt.push(typeof x === "string" ? x : (x?.uuid ?? x?.tokenId ?? "")); };
    push(f.targets); push(f.hitTargetUuids); push(f.saveUuids); push(f.failedSaveUuids); push(f.superSaverUuids); push(f.semiSuperSaverUuids); push(f.criticalSaveUuids); push(f.fumbleSaveUuids);
    const mine = tgt.filter(u => my.some(id => u.endsWith("." + id)));
    if (mine.length) out.hits.push({ id: m.id, ts: ts, type: mt, speaker: m.speaker?.alias ?? null, targets: mine, isHit: f.isHit ?? null, itemCardId: f.itemCardId ?? null });
  }
}
out.lastTs = out.now;
return out;
'@
$js = $js.Replace('__MY__', $myJson)

function Convert-CliJson([string]$raw) {
  $i = $raw.IndexOf('{'); $j = $raw.LastIndexOf('}')
  if ($i -lt 0 -or $j -lt $i) { throw "non-json: $($raw.Substring(0, [Math]::Min(200, $raw.Length)))" }
  $p = $raw.Substring($i, $j - $i + 1) | ConvertFrom-Json
  if ($p.PSObject.Properties.Name -contains 'ok') { if (-not $p.ok) { throw "cli not ok: $($p.error.code)" }; return $p.data }
  return $p
}

$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('deputy-watch-' + [guid]::NewGuid().ToString('N') + '.js')
Set-Content -LiteralPath $tmp -Value $js -Encoding UTF8
$deadline = (Get-Date).AddSeconds($TimeoutSec)
$errCount = 0
try {
  while ((Get-Date) -lt $deadline) {
    try {
      $raw = & arcanedesk-cli @common debug-eval --script "@$tmp" --arg (@{ lastTs = $lastTs } | ConvertTo-Json -Compress) 2>&1 | Out-String
      $d = Convert-CliJson $raw
      $lastTs = [long]$d.lastTs
      if ($d.battleId -ne $BattleId) { Write-Output ("WATCH_BATTLE_CHANGED active={0} ended={1}" -f $d.battleId, $d.ended); exit 0 }
      if ($d.ended) { Write-Output ("WATCH_ENDED battle={0}" -f $BattleId); exit 0 }
      $tid = [string]$d.tokenId
      if ($tid -and ($MyTokenIds -contains $tid)) { Write-Output ("WATCH_MY_TURN round={0} index={1} token={2} name={3}" -f $d.round, $d.index, $tid, $d.name); exit 0 }
      if (@($d.hits).Count -gt 0) {
        foreach ($h in @($d.hits)) { Write-Output ("WATCH_TRIGGER type={0} speaker={1} targets={2} isHit={3} msg={4}" -f $h.type, $h.speaker, (@($h.targets) -join ','), $h.isHit, $h.id) }
        Write-Output ("WATCH_TRIGGER round={0} index={1} active={2}" -f $d.round, $d.index, $tid)
        exit 0
      }
      $errCount = 0
    } catch {
      $errCount++
      if ($errCount -ge 10) { Write-Output ("WATCH_ERROR " + $_.Exception.Message); exit 1 }
    }
    Start-Sleep -Milliseconds $IntervalMs
  }
} finally { Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue }
Write-Output 'WATCH_TIMEOUT'
exit 0

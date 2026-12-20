#requires -Version 7
<#
  DM 会话/战斗与全仓库语法离线回归：
    1) 全仓库 *.ps1 AST 语法检查
    2) skills\fvtt-pl-mode\scripts\js\*.js async 函数体语法检查（通过 node）
    3) mock arcanedesk-cli 测试 fvtt-session.ps1（空日志首次 Collect、重复 Collect 幂等、Report 统计、Finish 未授权拦截）
       与 fvtt-combat-runner.ps1（Guard 拦截 RESOLVE_DIALOG）
#>
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$dm = Join-Path $repo 'skills\fvtt-combat-dm\scripts'

# 1) PowerShell 语法全扫（排除 .git / release）
$psFiles = @(Get-ChildItem -LiteralPath $repo -Filter *.ps1 -Recurse -File | Where-Object { $_.FullName -notmatch '\\\.git\\|\\release\\' })
foreach ($file in $psFiles) {
  $e = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$null, [ref]$e)
  if ($e -and $e.Count -gt 0) { throw ("PS1 syntax error in {0}: {1}" -f $file.FullName, ($e -join '; ')) }
}

# 2) PL & DM 页面端 JS async 函数体语法检查（保留版 skill + cli 内置浏览器脚本）
$plJsDirs = @(
  (Join-Path $repo 'skills\fvtt-pl-mode\scripts\js'),
  (Join-Path $repo 'cli\src\pl\browser'),
  (Join-Path $repo 'cli\src\dm\browser')
)
$jsCheck = @'
const fs = require("fs"), path = require("path");
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
for (const dir of process.argv.slice(1)) {
  if (!fs.existsSync(dir)) throw new Error("Missing dir: " + dir);
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".js")) continue;
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    new AsyncFunction("arg", src);
  }
}
'@
& node -e $jsCheck @plJsDirs
if ($LASTEXITCODE -ne 0) { throw 'Browser JS async syntax check failed' }

# 2b) 统一 CLI TypeScript 入口加载检查（Node 24 原生 TS 擦除）
foreach ($entryRel in @('cli\bin\fvtt.ts', 'cli\bin\fvtt-pl.ts', 'cli\bin\fvtt-dm.ts')) {
  $cliEntry = Join-Path $repo $entryRel
  $cliVerOut = & node $cliEntry --version 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0 -or $cliVerOut.Trim() -notmatch '^\d+\.\d+\.\d+') {
    throw ("CLI TS startup check failed ($entryRel): " + $cliVerOut)
  }
}

# 3) Mock CLI 集成回归
$test = Join-Path ([IO.Path]::GetTempPath()) ('fvtt-dm-selftest-' + [guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($test) | Out-Null
try {
  $env:FVTT_ASSISTANT_CONFIG = Join-Path $test 'test-config.json'
  '{"targetUrl":"http://localhost:30000/game"}' | Set-Content -LiteralPath $env:FVTT_ASSISTANT_CONFIG -Encoding utf8

  function global:arcanedesk-cli {
    if ($args -contains 'turn-context') {
      return '{"battleId":"B","turn":{"round":2,"index":0,"tokenId":"A"},"actor":{"hp":{"value":7}}}'
    }
    if ($args -notcontains 'debug-eval') { throw 'Unexpected command' }
    $f = $args[[array]::IndexOf($args, '--script') + 1].Substring(1)
    $source = Get-Content -LiteralPath $f -Raw
    $argJson = ($source -split 'return await session\(')[-1].Trim().TrimEnd(';', ')') | ConvertFrom-Json
    if ($argJson.mode -eq 'Collect') {
      if ($argJson.cursor -eq 0) {
        return '{"ok":true,"data":{"battle":"B","run":"R","latest":2,"lost":0,"dirty":false,"events":[{"seq":1,"type":"workflow","token":"A"},{"seq":2,"type":"change","token":"A","delta":{"hp":[10,3]}}]}}'
      }
      return '{"ok":true,"data":{"battle":"B","run":"R","latest":2,"lost":0,"dirty":false,"events":[]}}'
    }
    if ($argJson.mode -eq 'Guard' -and $argJson.round -eq 2 -and $argJson.token -ceq 'A') {
      return '{"ok":false,"error":{"code":"RESOLVE_DIALOG","message":"Attack Roll"}}'
    }
    throw "Unexpected request: $($argJson | ConvertTo-Json -Compress)"
  }

  $session = Join-Path $dm 'fvtt-session.ps1'
  1..2 | ForEach-Object { & $session -Mode Collect -BattleId B -WorldId W -SceneId S | Out-Null }
  $rep = & $session -Mode Report -BattleId B | ConvertFrom-Json
  if ($rep.observedEvents -ne 2 -or $rep.tokens[0].hpLost -ne 7 -or $rep.tokens[0].workflows -ne 1) {
    throw ("report mismatch: " + ($rep | ConvertTo-Json -Compress))
  }

  $plan = Join-Path $test 'test-plan.json'
  '{"battleId":"B","steps":[{"tokenId":"A","ops":[{"move":[150,300]}]}]}' | Set-Content -LiteralPath $plan -Encoding utf8
  $caughtGuard = $false
  try { & (Join-Path $dm 'fvtt-combat-runner.ps1') -PlanFile $plan | Out-Null } catch {
    if ($_.Exception.Message -match 'RESOLVE_DIALOG') { $caughtGuard = $true } else { throw }
  }
  if (-not $caughtGuard) { throw 'missed guard RESOLVE_DIALOG' }

  $caughtConsent = $false
  try { & $session -Mode Finish -BattleId B | Out-Null } catch {
    if ($_.Exception.Message -match 'confirm before') { $caughtConsent = $true } else { throw }
  }
  if (-not $caughtConsent) { throw 'missed Finish consent guard' }

  Write-Output ("PASS: ps1-syntax({0}), pl-js-syntax, report, duplicate-collect, runner-guard, consent" -f $psFiles.Count)
} finally {
  Remove-Item Env:FVTT_ASSISTANT_CONFIG -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $test -Recurse -Force -ErrorAction SilentlyContinue
}
exit 0

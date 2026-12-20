<#
  全仓库静态语法与入口自检：
    1) 全仓库 *.ps1 AST 语法检查（排除 .git / release）
    2) cli\src\*\browser\*.js async 函数体语法检查（通过 node）
    3) 统一 CLI TypeScript 入口（fvtt.ts / fvtt-dm.ts / fvtt-pl.ts）启动检查
    4) skills\ 零遗留脚本守卫（确认 skills/ 内不再混入旧 .ps1/.js/.mjs/.py）
#>
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)

# 1) PowerShell 语法全扫（排除 .git / release / node_modules / dist）
$psFiles = @(Get-ChildItem -LiteralPath $repo -Filter *.ps1 -Recurse -File | Where-Object { $_.FullName -notmatch '\\\.git\\|\\release\\|\\node_modules\\|\\dist\\' })
foreach ($file in $psFiles) {
  $e = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$null, [ref]$e)
  if ($e -and $e.Count -gt 0) { throw ("PS1 syntax error in {0}: {1}" -f $file.FullName, ($e -join '; ')) }
}

# 2) CLI 浏览器端 JS async 函数体语法检查
$jsDirs = @(
  (Join-Path $repo 'cli\src\core\browser'),
  (Join-Path $repo 'cli\src\pl\browser'),
  (Join-Path $repo 'cli\src\dm\browser'),
  (Join-Path $repo 'cli\src\actor\browser')
)
$jsCheck = @'
const fs = require('fs'), path = require('path');
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
for (const dir of process.argv.slice(1)) {
  if (!fs.existsSync(dir)) throw new Error('Missing dir: ' + dir);
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.js')) continue;
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    new AsyncFunction('arg', src);
  }
}
'@
& node -e $jsCheck @jsDirs
if ($LASTEXITCODE -ne 0) { throw 'Browser JS async syntax check failed' }

# 3) 统一 CLI TypeScript 入口加载与版本号一致检查（Node 24 原生 TS 擦除）
$manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $repo 'manifest.json') | ConvertFrom-Json
$expectedVer = [string]$manifest.version
foreach ($entryRel in @('cli\bin\fvtt.ts', 'cli\bin\fvtt-pl.ts', 'cli\bin\fvtt-dm.ts')) {
  $cliEntry = Join-Path $repo $entryRel
  $cliVerOut = (& node $cliEntry --version 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or $cliVerOut -ne $expectedVer) {
    throw ("CLI TS startup/version check failed ($entryRel): got='$cliVerOut', expected='$expectedVer'")
  }
}

# 4) skills/ 零旧脚本守卫
$legacyScripts = @(Get-ChildItem -LiteralPath (Join-Path $repo 'skills') -Recurse -File | Where-Object { $_.Extension -in @('.ps1', '.js', '.mjs', '.py') })
if ($legacyScripts.Count -gt 0) {
  throw ("skills/ 中存在遗留脚本文件: " + (($legacyScripts | Select-Object -ExpandProperty FullName) -join ', '))
}

# 5) 术语表 glossary.json 单源哈希一致守卫
$gCli = Join-Path $repo 'cli\assets\glossary.json'
$gSkill = Join-Path $repo 'skills\fvtt-actor\references\glossary.json'
if ((Get-FileHash -LiteralPath $gCli -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $gSkill -Algorithm SHA256).Hash) {
  throw 'cli\assets\glossary.json 与 skills\fvtt-actor\references\glossary.json 内容不一致，请以 cli\assets\glossary.json 为源同步！'
}

# 6) 文档防腐守卫（拦截已删旧 Skill 名、已删脚本、旧外部 CLI 安装指引与失效参考链接）
$docGuardPattern = 'fvtt-pl-mode|fvtt-combat-dm|fvtt-combat-pc|fvtt-deputy-dm|fvtt-actor-create|fvtt-actor-translate|fvtt-actor-item-crud|fvtt-arcanedesk-local|fvtt-encounter-design|fvtt-plutonium-import|fvtt-active-effects|fvtt-dnd5e-locale|fvtt-dnd5e-data-model|deputy-common\.ps1|fvtt-onboard\.ps1|fvtt-check\.ps1|fvtt-launch-chrome\.ps1|fvtt-mode\.ps1|fvtt-rules-lookup\.ps1|fvtt-deputy-action\.ps1|lookup-name\.js|ARCANE_FVTT_DEBUG_EVAL|npm install -g @arcanedesk-cli|arcanedesk-local\.md'
$docTargets = @(
  'README.md', 'ONBOARDING.md', 'PL-MODE.md', 'DEPENDENCIES.md', 'AGENT-SETUP.md', 'PHILOSOPHY.md', 'MAINTAINING.md'
) | ForEach-Object { Join-Path $repo $_ } | Where-Object { Test-Path -LiteralPath $_ }
$docTargets += @(Get-ChildItem -LiteralPath (Join-Path $repo 'skills') -Recurse -File -Filter '*.md' | Select-Object -ExpandProperty FullName)
$docHits = @()
foreach ($docPath in $docTargets) {
  $matches = Select-String -LiteralPath $docPath -Pattern $docGuardPattern
  foreach ($m in $matches) {
    $rel = $docPath.Substring($repo.Length + 1)
    $docHits += ("{0}:{1}: {2}" -f $rel, $m.LineNumber, $m.Line.Trim())
  }
}
$agentSetupPath = Join-Path $repo 'AGENT-SETUP.md'
if (Test-Path -LiteralPath $agentSetupPath) {
  $hardcodedVer = Select-String -LiteralPath $agentSetupPath -Pattern 'fvtt-assistant-\d+\.\d+\.\d+\.tgz|#v\d+\.\d+\.\d+'
  foreach ($m in $hardcodedVer) {
    $docHits += ("AGENT-SETUP.md:{0}: 硬编码版本号 ({1})" -f $m.LineNumber, $m.Line.Trim())
  }
}
if ($docHits.Count -gt 0) {
  throw ("文档防腐守卫失败，发现已废弃引用:`n" + ($docHits -join "`n"))
}

Write-Output ("SYNTAX_AND_GUARD_OK ps1={0} jsDirs={1} legacySkillScripts=0 docsChecked={2}" -f $psFiles.Count, $jsDirs.Count, $docTargets.Count)
exit 0

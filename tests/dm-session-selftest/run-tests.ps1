<#
  全仓库静态语法与入口自检：
    1) 全仓库 *.ps1 AST 语法检查（排除 .git / release）
    2) cli\src\*\browser\*.js async 函数体语法检查（通过 node）
    3) 统一 CLI TypeScript 入口（fvtt.ts / fvtt-dm.ts / fvtt-pl.ts）启动检查
    4) skills\ 零遗留脚本守卫（确认 skills/ 内不再混入旧 .ps1/.js/.mjs/.py）
#>
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)

# 1) PowerShell 语法全扫（排除 .git / release）
$psFiles = @(Get-ChildItem -LiteralPath $repo -Filter *.ps1 -Recurse -File | Where-Object { $_.FullName -notmatch '\\\.git\\|\\release\\' })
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

# 3) 统一 CLI TypeScript 入口加载检查（Node 24 原生 TS 擦除）
foreach ($entryRel in @('cli\bin\fvtt.ts', 'cli\bin\fvtt-pl.ts', 'cli\bin\fvtt-dm.ts')) {
  $cliEntry = Join-Path $repo $entryRel
  $cliVerOut = & node $cliEntry --version 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0 -or $cliVerOut.Trim() -notmatch '^\d+\.\d+\.\d+') {
    throw ("CLI TS startup check failed ($entryRel): " + $cliVerOut)
  }
}

# 4) skills/ 零旧脚本守卫
$legacyScripts = @(Get-ChildItem -LiteralPath (Join-Path $repo 'skills') -Recurse -File | Where-Object { $_.Extension -in @('.ps1', '.js', '.mjs', '.py') })
if ($legacyScripts.Count -gt 0) {
  throw ("skills/ 中存在遗留脚本文件: " + (($legacyScripts | Select-Object -ExpandProperty FullName) -join ', '))
}

Write-Output ("SYNTAX_AND_GUARD_OK ps1={0} jsDirs={1} legacySkillScripts=0" -f $psFiles.Count, $jsDirs.Count)
exit 0

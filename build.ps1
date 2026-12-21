<#
  构建脚本（自动识别两种布局）：
    A) 工作区模式（作者本机）：脚本位于 <工作区>\dist\fvtt-assistant\build.ps1，
       且 <工作区>\.agents\skills\fvtt-pl\SKILL.md 存在：
         源 = <工作区>\.agents\skills\fvtt-*；镜像到 本包 skills\；zip 生成到 ..\fvtt-assistant-v<version>.zip
    B) 仓库模式（GitHub clone，独立仓库）：没有上面的工作区源目录，但 本包\skills\fvtt-pl\SKILL.md 存在：
         源 = 本包\skills\fvtt-*；zip 生成到 .\release\fvtt-assistant-v<version>.zip
  两者都：校验 manifest.json 的 skills 与源目录完全一致、每个 skill 有 SKILL.md；
          打包时只带包根文件 + skills\（不含 tests\、release\、.git\、临时状态）。
  用法:
    pwsh -File build.ps1              # 校验 + 同步(工作区模式) + 打包
    pwsh -File build.ps1 -CheckOnly   # 只校验（工作区模式：源与镜像是否一致；仓库模式：manifest/skills 是否有效），exit 1 = 失败
    pwsh -File build.ps1 -SkipZip     # 校验 + 同步，不打 zip
  ⚠ 工作区模式下不要直接改 dist\...\skills\（会被源目录镜像覆盖）；仓库模式下 skills\ 就是源。
  ⚠ 包根文档直接改本目录（README/ONBOARDING/PL-MODE/MAINTAINING 等）。
#>
param([switch]$CheckOnly, [switch]$SkipZip)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8

$pkg = $PSScriptRoot
$dist = Split-Path -Parent $pkg
$workspace = if ($dist) { Split-Path -Parent $dist } else { '' }
$wsSrc = if ($workspace) { Join-Path $workspace '.agents\skills' } else { '' }
$manifestPath = Join-Path $pkg 'manifest.json'
$manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath $manifestPath | ConvertFrom-Json
$version = [string]$manifest.version
if (-not $version) { throw 'manifest.json 缺少 version' }

$workspaceMode = [bool]$wsSrc -and (Test-Path -LiteralPath (Join-Path $wsSrc 'fvtt-pl\SKILL.md'))
if ($workspaceMode) {
  $mode = 'workspace'
  $sourceRoot = $wsSrc
  $packagedSkillsDir = Join-Path $pkg 'skills'
  $zipPath = Join-Path $dist ("fvtt-assistant-v{0}.zip" -f $version)
} else {
  $mode = 'repo'
  $sourceRoot = Join-Path $pkg 'skills'
  if (-not (Test-Path -LiteralPath (Join-Path $sourceRoot 'fvtt-pl\SKILL.md'))) {
    throw ("找不到技能源目录：工作区模式需要 {0}\fvtt-pl\SKILL.md；仓库模式需要 {1}\fvtt-pl\SKILL.md" -f $wsSrc, $sourceRoot)
  }
  $packagedSkillsDir = $sourceRoot
  $zipPath = Join-Path $pkg ("release\fvtt-assistant-v{0}.zip" -f $version)
}

$srcDirs = @(Get-ChildItem -LiteralPath $sourceRoot -Directory -Filter 'fvtt-*' | Sort-Object Name)
$srcNames = @($srcDirs.Name)
$manifestSkills = @($manifest.skills | ForEach-Object { [string]$_ })
$missingInManifest = @($srcNames | Where-Object { $manifestSkills -notcontains $_ })
$missingInSrc = @($manifestSkills | Where-Object { $srcNames -notcontains $_ })
if ($missingInManifest.Count -or $missingInSrc.Count) {
  throw ("manifest.skills 与源目录不一致：源中未登记=[{0}]；manifest 有但源中不存在=[{1}]。请先更新 manifest.json 的 skills。" -f ($missingInManifest -join ','), ($missingInSrc -join ','))
}
foreach ($d in $srcDirs) {
  if (-not (Test-Path -LiteralPath (Join-Path $d.FullName 'SKILL.md'))) { throw ("缺少 SKILL.md: {0}" -f $d.FullName) }
}
$cliSrc = Join-Path $pkg 'cli'
if (-not (Test-Path -LiteralPath (Join-Path $cliSrc 'bin\fvtt-pl.ts'))) {
  throw ("缺少统一 CLI 入口: {0}" -f (Join-Path $cliSrc 'bin\fvtt-pl.ts'))
}
if (-not (Test-Path -LiteralPath (Join-Path $cliSrc 'bin\fvtt-dm.ts'))) {
  throw ("缺少统一 DM CLI 入口: {0}" -f (Join-Path $cliSrc 'bin\fvtt-dm.ts'))
}
if (-not (Test-Path -LiteralPath (Join-Path $cliSrc 'bin\fvtt.ts'))) {
  throw ("缺少统一 CLI 根入口: {0}" -f (Join-Path $cliSrc 'bin\fvtt.ts'))
}
$rootPkgPath = Join-Path $pkg 'package.json'
if (Test-Path -LiteralPath $rootPkgPath) {
  $rootPkg = Get-Content -Raw -Encoding UTF8 -LiteralPath $rootPkgPath | ConvertFrom-Json
  if ([string]$rootPkg.version -ne $version) {
    throw ("package.json version ({0}) 与 manifest.json ({1}) 不一致" -f $rootPkg.version, $version)
  }
}
$cliPkgPath = Join-Path $cliSrc 'package.json'
if (Test-Path -LiteralPath $cliPkgPath) {
  $cliPkg = Get-Content -Raw -Encoding UTF8 -LiteralPath $cliPkgPath | ConvertFrom-Json
  if ([string]$cliPkg.version -ne $version) {
    throw ("cli\package.json version ({0}) 与 manifest.json ({1}) 不一致" -f $cliPkg.version, $version)
  }
}
if (Test-Path -LiteralPath (Join-Path $cliSrc 'node_modules')) {
  throw 'cli\node_modules 不应存在：本 CLI 保持零运行时依赖，严禁打包外部依赖。'
}
$gCli = Join-Path $cliSrc 'assets\glossary.json'
$gSkill = Join-Path $sourceRoot 'fvtt-actor\references\glossary.json'
if ((Test-Path -LiteralPath $gCli) -and (Test-Path -LiteralPath $gSkill)) {
  if ((Get-FileHash -LiteralPath $gCli -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $gSkill -Algorithm SHA256).Hash) {
    throw 'cli\assets\glossary.json 与 skills\fvtt-actor\references\glossary.json 不一致，请先同步术语表。'
  }
}
Write-Output ("BUILD mode={0} version={1} sourceSkills={2} manifestSkills={3} source={4}" -f $mode, $version, $srcNames.Count, $manifestSkills.Count, $sourceRoot)

# ---- 工作区模式：比较 源 vs dist 镜像；仓库模式：无镜像 ----
$diffs = [System.Collections.Generic.List[string]]::new()
if ($workspaceMode) {
  if (-not (Test-Path -LiteralPath $packagedSkillsDir)) { New-Item -ItemType Directory -Force -Path $packagedSkillsDir | Out-Null }
  foreach ($d in $srcDirs) {
    $dst = Join-Path $packagedSkillsDir $d.Name
    if (-not (Test-Path -LiteralPath $dst)) { $diffs.Add("missing-in-dist: $($d.Name)/"); continue }
    $srcMap = @{}
    foreach ($f in Get-ChildItem -LiteralPath $d.FullName -Recurse -File) { $srcMap[$f.FullName.Substring($d.FullName.Length + 1)] = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash }
    $dstMap = @{}
    foreach ($f in Get-ChildItem -LiteralPath $dst -Recurse -File) { $dstMap[$f.FullName.Substring($dst.Length + 1)] = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash }
    foreach ($k in $srcMap.Keys) {
      if (-not $dstMap.ContainsKey($k)) { $diffs.Add("missing-in-dist: $($d.Name)/$k") }
      elseif ($dstMap[$k] -ne $srcMap[$k]) { $diffs.Add("differs: $($d.Name)/$k") }
    }
    foreach ($k in $dstMap.Keys) { if (-not $srcMap.ContainsKey($k)) { $diffs.Add("extra-in-dist: $($d.Name)/$k") } }
  }
  foreach ($dd in @(Get-ChildItem -LiteralPath $packagedSkillsDir -Directory -ErrorAction SilentlyContinue)) {
    if ($srcNames -notcontains $dd.Name) { $diffs.Add("extra-skill-dir: $($dd.Name)/") }
  }
  Write-Output ("MIRROR diffs={0}" -f $diffs.Count)
  if ($diffs.Count -gt 0) {
    $diffs | Select-Object -First 30 | ForEach-Object { Write-Output ("  " + $_) }
    if ($diffs.Count -gt 30) { Write-Output ("  ... (+" + ($diffs.Count - 30) + ")") }
  }
}
if ($CheckOnly) {
  if ($diffs.Count -gt 0) { Write-Output 'CHECK-FAIL dist\skills 与源不一致（运行 build.ps1 同步）'; exit 1 }
  Write-Output 'CHECK-OK'
  exit 0
}

# ---- 工作区模式：镜像 ----
if ($workspaceMode -and $diffs.Count -gt 0) {
  foreach ($d in $srcDirs) {
    $dst = Join-Path $packagedSkillsDir $d.Name
    $null = robocopy $d.FullName $dst /MIR /NFL /NDL /NJH /NJS /NP
    if ($LASTEXITCODE -ge 8) { throw ("robocopy 失败: {0} exit={1}" -f $d.Name, $LASTEXITCODE) }
  }
  foreach ($dd in @(Get-ChildItem -LiteralPath $packagedSkillsDir -Directory)) {
    if ($srcNames -notcontains $dd.Name) { Remove-Item -LiteralPath $dd.FullName -Recurse -Force }
  }
  Write-Output ("SYNCED {0} -> {1}" -f $sourceRoot, $packagedSkillsDir)
}
if ($SkipZip) { Write-Output 'SKIP-ZIP'; exit 0 }

# ---- 打包：只带包根文件 + skills（临时 staging，避免把 .git / tests / release 带进 zip）----
$stage = Join-Path ([System.IO.Path]::GetTempPath()) ('fvtt-assistant-build-' + [guid]::NewGuid().ToString('N'))
$stagePkg = Join-Path $stage 'fvtt-assistant'
try {
  New-Item -ItemType Directory -Force -Path $stagePkg | Out-Null
  $rootFiles = @('LICENSE', 'README.md', 'ONBOARDING.md', 'PL-MODE.md', 'PHILOSOPHY.md', 'MAINTAINING.md', 'CHANGELOG.md', 'DEPENDENCIES.md', 'AGENT-SETUP.md', 'manifest.json', 'package.json', 'config.example.json', 'install.ps1', 'onboard.ps1', 'check.ps1', 'build.ps1')
  foreach ($f in $rootFiles) {
    $src = Join-Path $pkg $f
    if (-not (Test-Path -LiteralPath $src)) { throw ("缺少包根文件: {0}" -f $f) }
    Copy-Item -LiteralPath $src -Destination (Join-Path $stagePkg $f) -Force
  }
  Copy-Item -LiteralPath (Join-Path $pkg 'skills') -Destination (Join-Path $stagePkg 'skills') -Recurse -Force
  Copy-Item -LiteralPath $cliSrc -Destination (Join-Path $stagePkg 'cli') -Recurse -Force
  $zipDir = Split-Path -Parent $zipPath
  if (-not (Test-Path -LiteralPath $zipDir)) { New-Item -ItemType Directory -Force -Path $zipDir | Out-Null }
  if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::CreateFromDirectory($stagePkg, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $true)
  $z = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
  try {
    $normNames = @($z.Entries | ForEach-Object { $_.FullName -replace '\\', '/' })
    $hasPl = @($normNames | Where-Object { $_ -eq 'fvtt-assistant/skills/fvtt-pl/SKILL.md' }).Count -gt 0
    $hasDm = @($normNames | Where-Object { $_ -eq 'fvtt-assistant/skills/fvtt-dm/SKILL.md' }).Count -gt 0
    $hasActor = @($normNames | Where-Object { $_ -eq 'fvtt-assistant/skills/fvtt-actor/SKILL.md' }).Count -gt 0
    $hasCli = @($normNames | Where-Object { $_ -eq 'fvtt-assistant/cli/bin/fvtt-pl.ts' }).Count -gt 0
    $hasDmCli = @($normNames | Where-Object { $_ -eq 'fvtt-assistant/cli/bin/fvtt-dm.ts' }).Count -gt 0
    $bad = @($normNames | Where-Object { $_ -match '/\.git/|/tests/|/release/|/node_modules/' }).Count
    Write-Output ("ZIP {0} entries={1} bytes={2} hasPl={3} hasDm={4} hasActor={5} hasCli={6} hasDmCli={7} unwanted={8}" -f $zipPath, $z.Entries.Count, (Get-Item -LiteralPath $zipPath).Length, $hasPl, $hasDm, $hasActor, $hasCli, $hasDmCli, $bad)
  } finally { $z.Dispose() }

  # 同时产出单文件 npm 安装包 .tgz（供朋友/Agent 一行 npm i -g 安装）
  if (Test-Path -LiteralPath (Join-Path $pkg 'package.json')) {
    $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
    if ($npmCmd) {
      Push-Location -LiteralPath $pkg
      $prevEap = $ErrorActionPreference
      try {
        $ErrorActionPreference = 'Continue'
        $packOut = (& npm pack --silent --pack-destination $zipDir 2>&1 | Out-String).Trim()
        $packExit = $LASTEXITCODE
      } finally {
        $ErrorActionPreference = $prevEap
        Pop-Location
      }
      if ($packExit -ne 0) { throw ("npm pack 失败: " + $packOut) }
      $tgzPath = Join-Path $zipDir ("fvtt-assistant-{0}.tgz" -f $version)
      if (Test-Path -LiteralPath $tgzPath) {
        Write-Output ("TGZ {0} bytes={1}" -f $tgzPath, (Get-Item -LiteralPath $tgzPath).Length)

        # 同时产出 npm 安装分发包（tgz + AGENT-SETUP.md）
        $agentDoc = Join-Path $pkg 'AGENT-SETUP.md'
        if (Test-Path -LiteralPath $agentDoc) {
          $npmStage = Join-Path ([System.IO.Path]::GetTempPath()) ('fvtt-npm-build-' + [guid]::NewGuid().ToString('N'))
          $npmZipPath = Join-Path $zipDir ("fvtt-assistant-npm-v{0}.zip" -f $version)
          try {
            New-Item -ItemType Directory -Force -Path $npmStage | Out-Null
            Copy-Item -LiteralPath $tgzPath -Destination (Join-Path $npmStage (Split-Path -Leaf $tgzPath)) -Force
            Copy-Item -LiteralPath $agentDoc -Destination (Join-Path $npmStage 'AGENT-SETUP.md') -Force
            if (Test-Path -LiteralPath $npmZipPath) { Remove-Item -LiteralPath $npmZipPath -Force }
            [System.IO.Compression.ZipFile]::CreateFromDirectory($npmStage, $npmZipPath, [System.IO.Compression.CompressionLevel]::Optimal, $false)
            Write-Output ("NPM-ZIP {0} bytes={1}" -f $npmZipPath, (Get-Item -LiteralPath $npmZipPath).Length)
          } finally {
            Remove-Item -LiteralPath $npmStage -Recurse -Force -ErrorAction SilentlyContinue
          }
        }
      }
    }
  }
} finally {
  Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
}
exit 0

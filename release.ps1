<#
  发布新版本（在仓库根运行，如 D:\FvttAssistant）：
    1) 读 manifest.json 的 version，要求当前分支 main、README 里已有 v<version> 的版本记录、该 tag 尚未发布
    2) 跑离线回归 tests\pl-mode-selftest\run-tests.ps1（-SkipTests 可跳）
    3) 跑 build.ps1（仓库模式）生成 release\fvtt-assistant-v<version>.zip
    4) git add -A → 有改动则 commit "Release v<version>" → 打 annotated tag v<version>
    5) git push origin main + tag（-NoPush 可跳）
    6) 用 install.ps1 把 skills\fvtt-* 安装到运行环境（默认 D:\DND\5E\.agents\skills）并校验哈希一致
       —— 这一步是“发布新版本时自动更新 DND 目录下 skill”的唯一时机；skill 使用期间只读取已安装副本，不做任何复制
  用法:
    pwsh -File release.ps1                       # 正式发布：测试→打包→提交/tag/推送→安装到 DND 运行环境
    pwsh -File release.ps1 -DryRun               # 只打印状态与计划，不写入
    pwsh -File release.ps1 -SkipTests -NoPush    # 本地发版/调试（仍然 build + install）
    pwsh -File release.ps1 -InstallSkillsDir D:\some\workspace\.agents\skills
  发布前：改好 skills\ 与文档；在 README「版本」写 v<version>；改 manifest.json 的 version（built 可选）。
#>
param(
  [string]$InstallSkillsDir = 'D:\DND\5E\.agents\skills',
  [switch]$LinkCli,
  [switch]$SkipTests,
  [switch]$NoPush,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8

$repo = $PSScriptRoot
$psExe = (Get-Process -Id $PID).Path
if (-not (Test-Path -LiteralPath (Join-Path $repo 'manifest.json'))) { throw 'release.ps1 必须在仓库根（manifest.json 所在目录）运行。' }
$manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $repo 'manifest.json') | ConvertFrom-Json
$version = [string]$manifest.version
if (-not $version) { throw 'manifest.json 缺少 version。' }
$tag = "v$version"
$branch = (& git -C $repo rev-parse --abbrev-ref HEAD 2>$null | Out-String).Trim()
if ($branch -ne 'main') { throw ("release.ps1 期望在 main 分支（当前 {0}）；请先切回/合并到 main 再发布。" -f $branch) }
$dirty = (& git -C $repo status --porcelain | Out-String).Trim()
$tagExists = (& git -C $repo tag -l $tag | Out-String).Trim()
if ($tagExists) { throw ("tag {0} 已存在（版本 {1} 已发布过）；请先升级 manifest.json 的 version 并在 README 写新版本记录。" -f $tag, $version) }
$readme = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $repo 'README.md')
if ($readme -notmatch [regex]::Escape($tag)) { throw ("README.md 的「版本」里还没有 {0}；请先写版本历史再发布。" -f $tag) }
foreach ($req in @('skills\fvtt-onboarding\SKILL.md', 'skills\fvtt-dm\SKILL.md', 'skills\fvtt-pl\SKILL.md', 'skills\fvtt-actor\SKILL.md', 'cli\bin\fvtt-pl.ts', 'cli\bin\fvtt-dm.ts', 'cli\bin\fvtt.ts', 'tests\pl-mode-selftest\pl-cli.test.ts', 'tests\dm-cli-selftest\dm-cli.test.ts', 'tests\cli-extended-selftest\extended-cli.test.ts', 'tests\native-combat-selftest\native-combat.test.ts', 'tests\dm-session-selftest\run-tests.ps1', 'tests\dm-session-selftest\session.test.cjs', 'build.ps1', 'install.ps1')) {
  if (-not (Test-Path -LiteralPath (Join-Path $repo $req))) { throw ("仓库缺少 {0}" -f $req) }
}

Write-Output ("RELEASE version={0} tag={1} repo={2}" -f $version, $tag, $repo)
if ($DryRun) {
  Write-Output ("DRYRUN branch={0} dirty={1} would: tests -> build -> git commit({2}) -> tag {3} -> push main+tag -> install to {4}" -f $branch, [bool]$dirty, $(if ($dirty) { 'dirty changes' } else { 'no-change' }), $tag, $InstallSkillsDir)
  exit 0
}

# 1) 回归测试（PL CLI + DM CLI + Extended CLI + DM session Node + 全仓库语法检查）
if ($SkipTests) { Write-Output 'SKIP tests' }
else {
  & node (Join-Path $repo 'tests\pl-mode-selftest\pl-cli.test.ts')
  if ($LASTEXITCODE -ne 0) { throw ("PL 薄 CLI 离线回归失败（exit {0}）；发布中止。" -f $LASTEXITCODE) }
  & node (Join-Path $repo 'tests\dm-cli-selftest\dm-cli.test.ts')
  if ($LASTEXITCODE -ne 0) { throw ("DM 薄 CLI 离线回归失败（exit {0}）；发布中止。" -f $LASTEXITCODE) }
  & node (Join-Path $repo 'tests\cli-extended-selftest\extended-cli.test.ts')
  if ($LASTEXITCODE -ne 0) { throw ("扩展 CLI 离线回归失败（exit {0}）；发布中止。" -f $LASTEXITCODE) }
  & node (Join-Path $repo 'tests\native-combat-selftest\native-combat.test.ts')
  if ($LASTEXITCODE -ne 0) { throw ("原生战斗引擎离线回归失败（exit {0}）；发布中止。" -f $LASTEXITCODE) }
  & node (Join-Path $repo 'tests\dm-session-selftest\session.test.cjs')
  if ($LASTEXITCODE -ne 0) { throw ("DM session Node 回归失败（exit {0}）；发布中止。" -f $LASTEXITCODE) }
  & $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repo 'tests\dm-session-selftest\run-tests.ps1')
  if ($LASTEXITCODE -ne 0) { throw ("全仓库 PS1/JS/CLI 语法回归失败（exit {0}）；发布中止。" -f $LASTEXITCODE) }
  Write-Output 'TESTS OK'
}

# 2) 构建 release zip
& $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repo 'build.ps1')
if ($LASTEXITCODE -ne 0) { throw ("build.ps1 失败（exit {0}）；发布中止。" -f $LASTEXITCODE) }
$zip = Join-Path $repo ("release\fvtt-assistant-v{0}.zip" -f $version)
if (-not (Test-Path -LiteralPath $zip)) { throw ("缺少构建产物: {0}" -f $zip) }
Write-Output ("BUILT {0}" -f $zip)

# 3) 提交 + 打 tag
& git -C $repo add -A
if ($LASTEXITCODE -ne 0) { throw 'git add 失败。' }
$staged = (& git -C $repo status --porcelain | Out-String).Trim()
if ($staged) {
  & git -C $repo commit -q -m ("Release {0}" -f $tag)
  if ($LASTEXITCODE -ne 0) { throw 'git commit 失败。' }
  Write-Output ("COMMITTED {0}" -f $tag)
} else { Write-Output 'COMMIT skipped (no changes)' }
& git -C $repo tag -a $tag -m ("FVTT Assistant {0}" -f $tag)
if ($LASTEXITCODE -ne 0) { throw ("git tag 失败（{0}）" -f $tag) }
Write-Output ("TAGGED {0}" -f $tag)

# 4) 推送
if ($NoPush) { Write-Output 'PUSH skipped (-NoPush)' }
else {
  & git -C $repo push origin main
  if ($LASTEXITCODE -ne 0) { throw 'git push origin main 失败——本地 commit/tag 已建立；修好网络后 `git push origin main`，确认成功后再手动运行 install.ps1（不要跳过这一步就宣称已发布）。' }
  & git -C $repo push origin $tag
  if ($LASTEXITCODE -ne 0) { throw ("git push origin {0} 失败——本地 tag 已建立；修好后 `git push origin {0}`，再手动运行 install.ps1。" -f $tag) }
  Write-Output ("PUSHED main + {0}" -f $tag)
}

# 5) 安装到运行环境（DND 目录下的 skill 只在这里被更新）
if (-not (Test-Path -LiteralPath $InstallSkillsDir)) { New-Item -ItemType Directory -Force -Path $InstallSkillsDir | Out-Null }
$installArgs = @('-SkillsDir', $InstallSkillsDir, '-SkipConfig', '-CleanObsolete')
if ($LinkCli) { $installArgs += '-LinkCli' }
& $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repo 'install.ps1') @installArgs
if ($LASTEXITCODE -ne 0) { throw ("install.ps1 失败（exit {0}）；发布版本已推送，但运行环境未更新——修好后重跑 install.ps1。" -f $LASTEXITCODE) }

# 6) 校验安装副本与仓库 skills 哈希一致
$srcRoot = Join-Path $repo 'skills'
$diff = 0
$count = 0
foreach ($d in Get-ChildItem -LiteralPath $srcRoot -Directory -Filter 'fvtt-*') {
  $count++
  $dstDir = Join-Path $InstallSkillsDir $d.Name
  if (-not (Test-Path -LiteralPath $dstDir)) { $diff++; Write-Output ("MISSING installed: {0}" -f $d.Name); continue }
  $a = @{}
  foreach ($f in Get-ChildItem -LiteralPath $d.FullName -Recurse -File) { $a[$f.FullName.Substring($d.FullName.Length + 1)] = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash }
  $b = @{}
  foreach ($f in Get-ChildItem -LiteralPath $dstDir -Recurse -File) { $b[$f.FullName.Substring($dstDir.Length + 1)] = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash }
  $skillDiff = $false
  foreach ($k in $a.Keys) { if (-not $b.ContainsKey($k) -or $b[$k] -ne $a[$k]) { $skillDiff = $true; break } }
  if (-not $skillDiff) { foreach ($k in $b.Keys) { if (-not $a.ContainsKey($k)) { $skillDiff = $true; break } } }
  if ($skillDiff) { $diff++; Write-Output ("DIFF installed: {0}" -f $d.Name) }
}
# 同时校验 cli\ 安装副本哈希一致（LinkCli 模式直接指向仓库源码，跳过副本校验）
if (-not $LinkCli) {
  $cliSrcDir = Join-Path $repo 'cli'
  $cliDstDir = [System.IO.Path]::GetFullPath((Join-Path $InstallSkillsDir '..\fvtt-cli'))
  if (-not (Test-Path -LiteralPath $cliDstDir)) { $diff++; Write-Output 'MISSING installed: fvtt-cli' }
  else {
    $ca = @{}
    foreach ($f in Get-ChildItem -LiteralPath $cliSrcDir -Recurse -File) { $ca[$f.FullName.Substring($cliSrcDir.Length + 1)] = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash }
    $cb = @{}
    foreach ($f in Get-ChildItem -LiteralPath $cliDstDir -Recurse -File) { $cb[$f.FullName.Substring($cliDstDir.Length + 1)] = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash }
    $cliDiff = $false
    foreach ($k in $ca.Keys) { if (-not $cb.ContainsKey($k) -or $cb[$k] -ne $ca[$k]) { $cliDiff = $true; break } }
    if (-not $cliDiff) { foreach ($k in $cb.Keys) { if (-not $ca.ContainsKey($k)) { $cliDiff = $true; break } } }
    if ($cliDiff) { $diff++; Write-Output 'DIFF installed: fvtt-cli' }
  }
}
if ($diff -gt 0) { throw ("安装校验失败：{0} 项与仓库不一致；发布版本已推送，但运行环境不完整。" -f $diff) }
Write-Output ("RELEASE OK {0} | installed -> {1} + fvtt-cli | verified {2} skills" -f $tag, $InstallSkillsDir, $count)
exit 0

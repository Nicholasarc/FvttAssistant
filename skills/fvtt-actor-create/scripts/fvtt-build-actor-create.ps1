#requires -Version 7
<#
  生成 arcanedesk-cli actor-create 的 --json 入参文件（只写本地请求文件，不碰 Foundry、不创建 Actor）。
  可选把做好的 token PNG 打包进 image.upload（内容寻址 arcanedesk/assets/<sha256>.png），
  actor-create 会在同一个请求里上传并设好 img + prototypeToken.texture.src。

  用法:
    pwsh -File fvtt-build-actor-create.ps1 -Name "半龙（蓝鳞）" -ActorType npc
    pwsh -File fvtt-build-actor-create.ps1 -Name "半龙（蓝鳞）" -ActorType npc -TokenPath .\.fvtt-assistant\tokens\半龙（蓝鳞）-token.png
    pwsh -File fvtt-build-actor-create.ps1 -Name "哥布林头目" -PackId "dnd5e.monsters" -EntryId "goblin" -PrototypeName "哥布林头目"
  参数:
    -Name         Actor 名字（必填；不能和世界里已有 Actor 重名）
    -ActorType    blank 的模板类型：npc（默认；怪物/NPC/普通角色都用它）或 character（玩家角色模板）。
                  只有用户明确说“玩家角色 / 冒险者 / 为自己车卡 / PC / 我的角色”时才传 character；含糊/默认一律 npc。
    -PackId/-EntryId  同时给 → 从合集条目复制（compendium）；都不给 → 空白 Actor
    -TokenPath    512 圆框 token PNG（fvtt-make-token.py 的 <name>-token.png）；给了就嵌入上传
    -FolderId     可选：放到某个 Actor 文件夹
    -PrototypeName 可选：prototypeToken.name（默认由系统取）
    -WorldId/-Origin 默认读 .fvtt-assistant.json + world-info（只读）；也可显式传
    -RequestId    默认自动生成（唯一）；同一逻辑请求重试要复用同一个 requestId（重跑本脚本会生成新的！）
    -OutFile      默认 <stateDir>\actor-create-<slug>.json
    -ConfigPath   .fvtt-assistant.json 路径（默认从当前目录向上找）
    -Force        覆盖已有 OutFile（会生成新的 requestId → 新的创建请求，只在旧请求已 rejected 时用）

  输出: PAYLOAD/REQUEST/WORLD/ACTOR/IMAGE 摘要 + 下一步要执行的 actor-create 命令（写入，需要当次用户确认）。
#>
param(
  [Parameter(Mandatory)][string]$Name,
  [ValidateSet('npc', 'character')][string]$ActorType = 'npc',
  [string]$PackId = '',
  [string]$EntryId = '',
  [string]$TokenPath = '',
  [string]$FolderId = '',
  [string]$PrototypeName = '',
  [string]$WorldId = '',
  [string]$Origin = '',
  [string]$RequestId = '',
  [string]$OutFile = '',
  [string]$ConfigPath = '',
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8

function Find-ConfigPath([string]$given) {
  if ($given) { if (Test-Path -LiteralPath $given) { return (Resolve-Path -LiteralPath $given).Path } else { throw "配置文件不存在: $given" } }
  if ($env:FVTT_ASSISTANT_CONFIG -and (Test-Path -LiteralPath $env:FVTT_ASSISTANT_CONFIG)) { return (Resolve-Path -LiteralPath $env:FVTT_ASSISTANT_CONFIG).Path }
  $dir = (Get-Location).Path
  while ($dir) {
    $p = Join-Path $dir '.fvtt-assistant.json'
    if (Test-Path -LiteralPath $p) { return (Resolve-Path -LiteralPath $p).Path }
    $parent = Split-Path -Parent $dir
    if (-not $parent -or $parent -eq $dir) { break }
    $dir = $parent
  }
  return $null
}
function Get-Sha256Hex([byte[]]$bytes) {
  $h = [System.Security.Cryptography.SHA256]::HashData($bytes)
  return ([System.BitConverter]::ToString($h)).Replace('-', '').ToLowerInvariant()
}

if (-not $Name.Trim()) { throw '-Name 不能为空' }
if (($PackId -and -not $EntryId) -or ($EntryId -and -not $PackId)) { throw '合集来源需要同时给 -PackId 和 -EntryId（或都不给 = 空白 Actor）' }

$cfgPath = Find-ConfigPath $ConfigPath
$cfg = $null
if ($cfgPath) { $cfg = Get-Content -Raw -LiteralPath $cfgPath | ConvertFrom-Json -AsHashtable }
$workspace = if ($cfgPath) { Split-Path -Parent $cfgPath } else { (Get-Location).Path }

$targetUrl = if ($env:FVTT_TARGET_URL) { [string]$env:FVTT_TARGET_URL } elseif ($cfg -and $cfg.targetUrl) { [string]$cfg.targetUrl } else { '' }
$port = if ($env:FVTT_CDP_PORT) { [string]$env:FVTT_CDP_PORT } elseif ($cfg -and $cfg.cdpPort) { [string]$cfg.cdpPort } else { '9333' }
$pageProfile = if ($env:FVTT_PROFILE) { [string]$env:FVTT_PROFILE } elseif ($cfg -and $cfg.profile) { [string]$cfg.profile } else { 'foundry' }
$stateRaw = if ($cfg -and $cfg.stateDir) { [string]$cfg.stateDir } else { '.fvtt-assistant/state' }
$stateDir = if ([System.IO.Path]::IsPathRooted($stateRaw)) { $stateRaw } else { Join-Path $workspace $stateRaw }

$u = $null
if ($targetUrl -and [uri]::TryCreate($targetUrl, [UriKind]::Absolute, [ref]$u) -and ($u.Scheme -eq 'http' -or $u.Scheme -eq 'https')) { } else { $u = $null }
if (-not $Origin) {
  if ($cfg -and $cfg.origin) { $Origin = [string]$cfg.origin }
  elseif ($u) { $Origin = $u.GetLeftPart([UriPartial]::Authority) }
}
if (-not $Origin) { throw '缺少 origin：配置里没有 targetUrl，请传 -Origin "https://host:port"（或提供 .fvtt-assistant.json / -ConfigPath）' }
$Origin = $Origin.TrimEnd('/')
$ou = $null
if (-not ([uri]::TryCreate($Origin, [UriKind]::Absolute, [ref]$ou) -and ($ou.Scheme -eq 'http' -or $ou.Scheme -eq 'https'))) { throw "Origin 不是合法的 http(s) 地址: $Origin" }

if (-not $WorldId) {
  if (-not ($targetUrl -and $u)) { throw '缺少世界 id：传 -WorldId，或提供带 targetUrl 的配置以便只读调用 world-info' }
  $cliBase = @('--port', $port, '--profile', $pageProfile, '--target-url', $targetUrl)
  $raw = & arcanedesk-cli @cliBase world-info 2>&1 | Out-String
  $j = $null
  $i = $raw.IndexOf('{'); $k = $raw.LastIndexOf('}')
  if ($i -ge 0 -and $k -gt $i) { try { $j = $raw.Substring($i, $k - $i + 1) | ConvertFrom-Json -Depth 20 } catch { $j = $null } }
  if ($j -and $j.ok -and $j.data -and $j.data.world -and $j.data.world.id) { $WorldId = [string]$j.data.world.id }
  else { throw ("取不到 world.id（world-info 失败）。请先确认连接（fvtt-check.ps1），或显式传 -WorldId。原始输出: " + ($raw -replace '\s+', ' ').Trim().Substring(0, [Math]::Min(240, ($raw -replace '\s+', ' ').Trim().Length))) }
}

if (-not $RequestId) {
  $RequestId = 'dsh-actor-' + (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssfff') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
}
if ($RequestId -notmatch '^[A-Za-z0-9._-]{8,128}$') { throw "RequestId 不合法（要求 8~128 位 [A-Za-z0-9._-]）: $RequestId" }

$payload = [ordered]@{}
$payload.world = [ordered]@{ id = $WorldId; origin = $Origin }
$payload.requestId = $RequestId
$payload.name = $Name.Trim()
if ($PackId) { $payload.source = [ordered]@{ kind = 'compendium'; packId = $PackId; entryId = $EntryId } }
else { $payload.source = [ordered]@{ kind = 'blank'; actorType = $ActorType } }
if ($PrototypeName) { $payload.prototypeToken = [ordered]@{ name = $PrototypeName } }
if ($FolderId) { $payload.folderId = $FolderId }

$imageInfo = 'none（Actor 会用系统默认头像）'
if ($TokenPath) {
  $tp = Resolve-Path -LiteralPath $TokenPath -ErrorAction SilentlyContinue
  if (-not $tp) { throw "Token 图不存在: $TokenPath" }
  $tp = $tp.Path
  if ([System.IO.Path]::GetExtension($tp).ToLowerInvariant() -ne '.png') { throw "Token 图必须是 PNG: $tp" }
  $bytes = [System.IO.File]::ReadAllBytes($tp)
  if ($bytes.Length -le 0) { throw "Token 图是空文件: $tp" }
  if ($bytes.Length -gt 10485760) { throw "Token 图超过 10 MiB（actor-create 上传上限）: $($bytes.Length) bytes" }
  $sha = Get-Sha256Hex $bytes
  $b64 = [Convert]::ToBase64String($bytes)
  if ($b64.Length -gt 13981016) { throw 'Token 图 base64 超过 CLI 上限（13981016 字符）' }
  $dataPath = "arcanedesk/assets/$sha.png"
  $payload.image = [ordered]@{
    dataPath = $dataPath
    upload   = [ordered]@{ base64 = $b64; hash = $sha; mimeType = 'image/png'; extension = 'png' }
  }
  $imageInfo = "$dataPath  ($($bytes.Length) bytes, sha256=$sha)"
}

$safe = ($Name.Trim() -replace '[\\/:*?"<>|\s]+', '_').Trim('._')
if (-not $safe) { $safe = 'actor' }
if (-not $OutFile) { $OutFile = Join-Path $stateDir ("actor-create-$safe.json") }
$OutFile = [System.IO.Path]::GetFullPath($OutFile)
if ((Test-Path -LiteralPath $OutFile) -and -not $Force) { throw "请求文件已存在: $OutFile（为避免误用旧 requestId，换 -OutFile，或 -Force 覆盖并生成新的 requestId）" }
$outDir = Split-Path -Parent $OutFile
if ($outDir -and -not (Test-Path -LiteralPath $outDir)) { New-Item -ItemType Directory -Force -Path $outDir | Out-Null }
Set-Content -LiteralPath $OutFile -Value ($payload | ConvertTo-Json -Depth 10) -Encoding UTF8

$sourceText = if ($PackId) { "compendium $PackId / $EntryId" } else { "blank $ActorType" }
Write-Output "PAYLOAD  $OutFile"
Write-Output "REQUEST  $RequestId"
Write-Output "WORLD    $WorldId @ $Origin"
Write-Output "ACTOR    $($payload.name) ($sourceText)"
if (-not $PackId) {
  if ($ActorType -eq 'npc') { Write-Output 'TEMPLATE npc（默认：怪物/NPC 模板；只有用户明确要玩家角色/冒险者/为自己车卡才用 character）' }
  else { Write-Output 'TEMPLATE character（玩家角色模板 —— 仅限用户明确要求；含糊时请改回 npc）' }
}
Write-Output "IMAGE    $imageInfo"
Write-Output ''
Write-Output '下一步（写入 Foundry 世界，执行前先向用户展示摘要并取得当次确认）：'
if ($targetUrl) {
  Write-Output ("  arcanedesk-cli --port {0} --profile {1} --target-url `"{2}`" actor-create --json `"@{3}`"" -f $port, $pageProfile, $targetUrl, $OutFile)
} else {
  Write-Output ("  arcanedesk-cli actor-create --json `"@{0}`"" -f $OutFile)
}
Write-Output '结果里看 data.status（completed 才算成功）；若 indeterminate/partial 不要重放，先用 actor-search / actor-get 回读核对。'
exit 0

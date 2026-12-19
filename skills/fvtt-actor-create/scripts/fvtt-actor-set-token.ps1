#requires -Version 7
<#
  把做好的 token PNG（+ 可选方形人像）上传到 Foundry，并设到一个已有 Actor：
    1) arcanedesk-cli asset-upload  → arcanedesk/assets/<sha256>.png（内容寻址；同图重复上传结果一致）
    2) arcanedesk-cli actor-update  → img / prototypeToken.texture.src / prototypeToken.ring.subject.texture
    3) 检查返回的 actor 字段确认已生效（未生效就报 FAIL，不猜）
  注意：这是写操作。脚本只负责执行；调用前请先向用户展示"改哪个 Actor、设哪张图"并取得当次确认。
  用法:
    pwsh -File fvtt-actor-set-token.ps1 -Actor <actorId|uuid|名称> -TokenPath <...-token.png> [-PortraitPath <...-portrait.png>] [-DryRun]
    -PortraitPath 给了 → Actor 头像 img 用方形人像；不给 → img 也用 token 图。
    -DryRun 只打印将要上传的文件与 payload，不调用 CLI。
#>
param(
  [Parameter(Mandatory)][string]$Actor,
  [Parameter(Mandatory)][string]$TokenPath,
  [string]$PortraitPath = '',
  [string]$ConfigPath = '',
  [switch]$DryRun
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
function ConvertFrom-CliJson([string]$raw) {
  if (-not $raw) { return $null }
  $i = $raw.IndexOf('{'); $j = $raw.LastIndexOf('}')
  if ($i -lt 0 -or $j -lt $i) { return $null }
  try { return ($raw.Substring($i, $j - $i + 1) | ConvertFrom-Json -Depth 40) } catch { return $null }
}
function Short([string]$s, [int]$n = 260) { $one = ($s -replace '\s+', ' ').Trim(); if ($one.Length -gt $n) { return $one.Substring(0, $n) + '…' } return $one }

$cfgPath = Find-ConfigPath $ConfigPath
if (-not $cfgPath) { throw '找不到 .fvtt-assistant.json（用 -ConfigPath 指定）' }
$cfg = Get-Content -Raw -LiteralPath $cfgPath | ConvertFrom-Json -AsHashtable
$targetUrl = if ($env:FVTT_TARGET_URL) { [string]$env:FVTT_TARGET_URL } elseif ($cfg.targetUrl) { [string]$cfg.targetUrl } else { '' }
if (-not $targetUrl) { throw '配置缺少 targetUrl' }
$port = if ($env:FVTT_CDP_PORT) { [string]$env:FVTT_CDP_PORT } elseif ($cfg.cdpPort) { [string]$cfg.cdpPort } else { '9333' }
$pageProfile = if ($env:FVTT_PROFILE) { [string]$env:FVTT_PROFILE } elseif ($cfg.profile) { [string]$cfg.profile } else { 'foundry' }
$base = @('--port', $port, '--profile', $pageProfile, '--target-url', $targetUrl)

function Get-PngInfo([string]$path, [string]$label) {
  $rp = Resolve-Path -LiteralPath $path -ErrorAction SilentlyContinue
  if (-not $rp) { throw "$label 不存在: $path" }
  $full = $rp.Path
  if ([System.IO.Path]::GetExtension($full).ToLowerInvariant() -ne '.png') { throw "$label 必须是 PNG: $full" }
  $bytes = [System.IO.File]::ReadAllBytes($full)
  if ($bytes.Length -le 0) { throw "$label 是空文件: $full" }
  if ($bytes.Length -gt 10485760) { throw "$label 超过 10 MiB: $($bytes.Length) bytes" }
  $hash = Get-Sha256Hex $bytes
  return [pscustomobject]@{ Path = $full; Bytes = $bytes.Length; Hash = $hash; DataPath = "arcanedesk/assets/$hash.png" }
}

$tok = Get-PngInfo $TokenPath 'Token 图'
$por = if ($PortraitPath) { Get-PngInfo $PortraitPath 'Portrait 图' } else { $null }
$imgPath = if ($por) { $por.DataPath } else { $tok.DataPath }

$updates = [ordered]@{
  img                                    = $imgPath
  'prototypeToken.texture.src'           = $tok.DataPath
  'prototypeToken.ring.subject.texture'  = $tok.DataPath
}
$updateArgs = [ordered]@{ actorId = $Actor; updates = $updates }
$updateJson = $updateArgs | ConvertTo-Json -Depth 10 -Compress

if ($DryRun) {
  Write-Output 'PLAN（-DryRun：未调用 CLI、未写入 Foundry）'
  Write-Output ("  actor           = {0}" -f $Actor)
  Write-Output ("  token           = {0}  ({1} bytes, sha256 {2})" -f $tok.Path, $tok.Bytes, $tok.Hash)
  if ($por) { Write-Output ("  portrait        = {0}  ({1} bytes, sha256 {2})" -f $por.Path, $por.Bytes, $por.Hash) }
  else { Write-Output '  portrait        = (未给，img 也用 token 图)' }
  Write-Output ("  upload targetDir= arcanedesk/assets  (内容寻址文件名 <sha256>.png)")
  Write-Output ("  actor-update    = {0}" -f $updateJson)
  exit 0
}

function Invoke-Cli([string[]]$cliArgs, [string]$what) {
  $raw = & arcanedesk-cli @cliArgs 2>&1 | Out-String
  $code = $LASTEXITCODE
  $json = ConvertFrom-CliJson $raw
  if ($code -ne 0 -or -not $json -or -not $json.ok) {
    $m = if ($json -and $json.error) { "$($json.error.code): $($json.error.message)" } else { Short $raw }
    Write-Output ("[FAIL] {0} 失败: {1}" -f $what, $m)
    Write-Output ("       actor-update / asset-upload 的写入是直接调用；结果不确定时不要重放，先用 actor-get `"{0}`" --summary 回读核对，再决定。" -f $Actor)
    exit 1
  }
  return $json
}

# 1) 上传（内容寻址文件名，overwrite=true 对同内容幂等）
$uploaded = @{}
foreach ($item in @($tok) + $(if ($por) { @($por) } else { @() })) {
  $uploadArgs = [ordered]@{ sourcePath = $item.Path; targetDir = 'arcanedesk/assets'; filename = ($item.Hash + '.png'); overwrite = $true }
  $j = Invoke-Cli ($base + @('asset-upload', '--json', ($uploadArgs | ConvertTo-Json -Compress))) 'asset-upload'
  $path = if ($j.data -and $j.data.path) { [string]$j.data.path } else { $item.DataPath }
  if ($path -ne $item.DataPath) { $path = $item.DataPath }  # 以内容寻址路径为准
  $uploaded[$item.Hash] = $path
  Write-Output ("UPLOADED {0} -> {1}" -f $item.Path, $path)
}

# 2) 更新 Actor
$ju = Invoke-Cli ($base + @('actor-update', '--json', $updateJson)) 'actor-update'
$ac = if ($ju.data -and $ju.data.actor) { $ju.data.actor } else { $null }
if (-not $ac) {
  Write-Output '[FAIL] actor-update 返回里没有 actor，无法确认是否生效。请用 actor-get 回读。'
  exit 1
}

# 3) 回读确认
$gotImg = [string]$ac.img
$gotTok = if ($ac.prototypeToken) { [string]$ac.prototypeToken.img } else { '' }
$ok = ($gotImg -eq $imgPath -and $gotTok -eq $tok.DataPath)
Write-Output ("ACTOR    {0} ({1})" -f $ac.name, $ac.id)
Write-Output ("  img                            = {0}" -f $gotImg)
Write-Output ("  prototypeToken.texture.src     = {0}" -f $gotTok)
if ($ok) {
  Write-Output 'SET OK — Actor 头像与原型 Token 图已更新。已放置的 scene token 若用独立图片，需另行同步（默认原型图只影响以后放下的 token）。'
  exit 0
} else {
  Write-Output '[FAIL] 更新后读回的图片路径与预期不一致，请用 actor-get 回读核对；不要自动重放。'
  exit 1
}

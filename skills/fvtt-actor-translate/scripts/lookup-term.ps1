<#
.SYNOPSIS
  查询本地 5E 不全书搜索服务（5echmweb_search），为 DND 术语取权威中文译名。

.DESCRIPTION
  服务来自 https://github.com/DND5eChm/5echmweb_search（自行部署），
  默认 http://127.0.0.1:13000（可用 -BaseUrl 或 FVTT_RULES_URL 覆盖），索引《5E 不全书》（含《玩家手册2024》）。

.EXAMPLE
  pwsh -NoProfile -File lookup-term.ps1 -Keyword 'Aura of Protection'
  pwsh -NoProfile -File lookup-term.ps1 -Keyword '圣武士' -TitleOnly
  pwsh -NoProfile -File lookup-term.ps1 -Keyword 'Aura of Protection' -ContentIndex 159
#>
param(
  [Parameter(Mandatory = $true)][string]$Keyword,
  [int]$Top = 8,
  [switch]$TitleOnly,
  [int]$ContentIndex = 0,
  [string]$BaseUrl = $(if ($env:FVTT_RULES_URL) { $env:FVTT_RULES_URL.TrimEnd('/') } else { 'http://127.0.0.1:13000' }),
  [int]$PreviewChars = 220
)

$ErrorActionPreference = 'Stop'

function Test-Service {
  param([string]$base)
  try {
    Invoke-RestMethod -Uri "$base/api/search?keyword=test&pageSize=1" -TimeoutSec 5 | Out-Null
    return $true
  }
  catch { return $false }
}

if (-not (Test-Service $BaseUrl)) {
  Write-Output "服务未启动：$BaseUrl"
  Write-Output "请启动 5E 不全书搜索服务（github.com/DND5eChm/5echmweb_search，npm start），或用 -BaseUrl / FVTT_RULES_URL 指定地址"
  exit 2
}

if ($ContentIndex -gt 0) {
  $doc = Invoke-RestMethod -Uri "$BaseUrl/api/content/$ContentIndex" -TimeoutSec 30
  Write-Output "=== [$ContentIndex] $($doc.title) ==="
  Write-Output "path: $($doc.path)"
  Write-Output ''
  Write-Output $doc.content
  exit 0
}

$uri = "$BaseUrl/api/search?keyword=$([uri]::EscapeDataString($Keyword))&pageSize=$Top&titleOnly=$($TitleOnly.IsPresent.ToString().ToLower())"
$r = Invoke-RestMethod -Uri $uri -TimeoutSec 30

Write-Output "关键词: $Keyword    命中: $($r.total)    标题限定: $($TitleOnly.IsPresent)"
Write-Output ''

if ($r.total -eq 0) {
  Write-Output '资料库无此条。不要自行造词；可换英文原名或换用其他写法再查一次。'
  exit 1
}

foreach ($hit in $r.results) {
  Write-Output ("[{0}] {1}" -f $hit.index, $hit.title)
  Write-Output ("     path: {0}" -f $hit.path)
  if ($hit.preview) {
    $p = ($hit.preview -replace "`r?`n", ' ').Trim()
    if ($p.Length -gt $PreviewChars) { $p = $p.Substring(0, $PreviewChars) + '…' }
    Write-Output ("     {0}" -f $p)
  }
  Write-Output ''
}

Write-Output "取正文：pwsh -NoProfile -File lookup-term.ps1 -Keyword '$Keyword' -ContentIndex <index>"
exit 0

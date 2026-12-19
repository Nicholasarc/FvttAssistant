#requires -Version 7
<#
  5E 不全书规则速查（可选；走「不全书搜索」服务的 /api/search，不靠模型记忆）
  服务地址：环境变量 FVTT_RULES_URL（默认 http://127.0.0.1:13000）。服务本身见 github.com/DND5eChm/5echmweb_search（npm start）。
  用法:
    pwsh -File fvtt-rules-lookup.ps1 -Keyword "掩护" [-Max 5] [-TitleOnly]
    pwsh -File fvtt-rules-lookup.ps1 -Keyword "专注" -Max 3 -Full     # 打印完整正文
  输出: [n] 标题 (index=..) / path / 摘要（默认截 420 字；-Full 不截）
#>
param(
  [Parameter(Mandatory = $true)][string]$Keyword,
  [int]$Max = 5,
  [switch]$TitleOnly,
  [switch]$Full
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8
$base = if ($env:FVTT_RULES_URL) { $env:FVTT_RULES_URL.TrimEnd('/') } else { 'http://127.0.0.1:13000' }
$url = $base + '/api/search?keyword=' + [uri]::EscapeDataString($Keyword) + "&pageSize=$Max"
if ($TitleOnly) { $url += '&titleOnly=true' }
try { $j = Invoke-RestMethod -Uri $url -TimeoutSec 20 }
catch { Write-Output ("RULES_LOOKUP_FAILED: " + $_.Exception.Message); Write-Output "check FVTT_RULES_URL / start the 5E 不全书 search service (5echmweb_search)"; exit 1 }
Write-Output ("TOTAL {0}  (pageSize={1}, titleOnly={2})" -f $j.total, $Max, [bool]$TitleOnly)
$i = 0
foreach ($r in @($j.results)) {
  $i++
  Write-Output ("[{0}] {1}  (index={2})" -f $i, $r.title, $r.index)
  Write-Output ("    path: {0}" -f $r.path)
  $txt = if ($Full) { [string]$r.content } else { [string]$r.preview }
  $txt = ($txt -replace '\s+', ' ').Trim()
  if (-not $Full -and $txt.Length -gt 420) { $txt = $txt.Substring(0, 420) + '…' }
  if ($txt) { Write-Output ("    " + $txt) }
}
if (-not $j.results -or @($j.results).Count -eq 0) { Write-Output 'NO_HITS — 换同义词/更短的关键词，或去掉 -TitleOnly' }

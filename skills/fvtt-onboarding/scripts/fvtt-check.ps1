#requires -Version 7
<#
  只读体检：FVTT 套组接入是否可用。
  只读本地配置/环境，并调用只读的 CLI 命令（tabs / doctor / world-info / debug-eval 读模块清单）；
  不写 Foundry 世界、不改配置文件。
  用法:
    pwsh -File fvtt-check.ps1                      # 从当前目录向上找 .fvtt-assistant.json
    pwsh -File fvtt-check.ps1 -ConfigPath D:\ws\.fvtt-assistant.json
    pwsh -File fvtt-check.ps1 -LocalOnly           # 只查本机环境，不连 CDP
    pwsh -File fvtt-check.ps1 -Json                # 机器可读输出
  退出码: 0 = 没有 FAIL（可有 WARN）；1 = 有 FAIL。
#>
param(
  [string]$ConfigPath = '',
  [switch]$LocalOnly,
  [switch]$Json,
  [int]$TimeoutSec = 30
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8

$script:Results = [System.Collections.Generic.List[object]]::new()
function Add-Result([string]$Area, [string]$Status, [string]$Detail) {
  $script:Results.Add([pscustomobject]@{ Area = $Area; Status = $Status; Detail = $Detail })
}
function Short([string]$s, [int]$n = 280) {
  if (-not $s) { return '' }
  $one = ($s -replace '\s+', ' ').Trim()
  if ($one.Length -gt $n) { return $one.Substring(0, $n) + '…' }
  return $one
}
function Resolve-ConfigPath([string]$given) {
  if ($given) {
    if (Test-Path -LiteralPath $given) { return (Resolve-Path -LiteralPath $given).Path }
    return $null
  }
  if ($env:FVTT_ASSISTANT_CONFIG -and (Test-Path -LiteralPath $env:FVTT_ASSISTANT_CONFIG)) {
    return (Resolve-Path -LiteralPath $env:FVTT_ASSISTANT_CONFIG).Path
  }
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
function ConvertFrom-CliJson([string]$raw) {
  if (-not $raw) { return $null }
  $i = $raw.IndexOf('{'); $j = $raw.LastIndexOf('}')
  if ($i -lt 0 -or $j -lt $i) { return $null }
  try { return ($raw.Substring($i, $j - $i + 1) | ConvertFrom-Json -Depth 40) } catch { return $null }
}
function Invoke-CliJson([string[]]$CliArgs, [int]$WaitSec = 30) {
  $raw = & arcanedesk-cli @CliArgs 2>&1 | Out-String
  $code = $LASTEXITCODE
  return [pscustomobject]@{ Raw = $raw.Trim(); ExitCode = $code; Json = (ConvertFrom-CliJson $raw) }
}

# ---------- 本机环境 ----------
Add-Result 'PowerShell' 'PASS' ("pwsh " + $PSVersionTable.PSVersion.ToString())

$nodeVer = ''
try { $nodeVer = (& node --version 2>&1 | Out-String).Trim() } catch { $nodeVer = '' }
if ($nodeVer -match '^v(\d+)\.') {
  $major = [int]$Matches[1]
  if ($major -eq 24) { Add-Result 'Node' 'PASS' "Node.js $nodeVer" }
  else { Add-Result 'Node' 'WARN' "Node.js $nodeVer（上游 setup 文档要求 24.x，其它版本未验证）" }
} else {
  Add-Result 'Node' 'WARN' '未找到 node；arcanedesk-cli 通过 npm 安装需要 Node.js 24.x'
}

$cliVer = ''
$cliAvailable = $false
try {
  $cliVer = (& arcanedesk-cli --version 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE -eq 0 -and $cliVer -match '^\d+\.\d+') { $cliAvailable = $true }
} catch { $cliVer = '' }
if ($cliAvailable) {
  Add-Result 'CLI' 'PASS' "arcanedesk-cli $cliVer"
} else {
  Add-Result 'CLI' 'FAIL' ("未检测到可用的 arcanedesk-cli。安装: npm install -g @arcanedesk-cli/cli@latest（需要 Node 24.x）。" + $(if ($cliVer) { " 输出: " + (Short $cliVer 160) } else { '' }))
}

# ---------- 可选组件（只提示，不计 FAIL） ----------
$rulesUrl = if ($env:FVTT_RULES_URL) { $env:FVTT_RULES_URL.TrimEnd('/') } else { 'http://127.0.0.1:13000' }
try {
  $rr = Invoke-RestMethod -Uri ("$rulesUrl/api/search?keyword=test&pageSize=1") -TimeoutSec 4
  if ($null -ne $rr.total) { Add-Result '不全书' 'PASS' "可选：搜索服务可用 $rulesUrl（total=$($rr.total)）" }
  else { Add-Result '不全书' 'INFO' "可选：$rulesUrl 有响应但不是预期格式（需要时检查服务）" }
} catch {
  Add-Result '不全书' 'INFO' "可选：未检测到搜索服务 $rulesUrl（规则速查/译名才需要，见 fvtt-onboarding §1.5）；不影响接入。"
}
$pilVer = ''
try { $pilVer = (& python -c "import PIL; print(PIL.__version__)" 2>$null | Out-String).Trim() } catch { $pilVer = '' }
if ($pilVer -match '^\d+') { Add-Result 'Pillow' 'PASS' "可选：Python Pillow $pilVer（token 裁切可用）" }
else { Add-Result 'Pillow' 'INFO' '可选：未检测到 Python Pillow（做 token 头像裁切时需要：pip install pillow）；不影响接入。' }

# ---------- 配置 ----------
$cfgPath = $null
try { $cfgPath = Resolve-ConfigPath $ConfigPath } catch { $cfgPath = $null }
$cfg = $null
$targetUrl = ''; $cdpPort = 9333; $pageProfile = 'foundry'; $mode = 'gm'
if (-not $cfgPath) {
  if ($ConfigPath) { Add-Result '配置' 'FAIL' "配置文件不存在: $ConfigPath" }
  else { Add-Result '配置' 'FAIL' '未找到 .fvtt-assistant.json。在新手引导里运行 onboard.ps1，或把 config.example.json 复制到工作区根目录并填写 targetUrl。' }
} else {
  try {
    $cfg = Get-Content -Raw -LiteralPath $cfgPath | ConvertFrom-Json -AsHashtable
  } catch {
    Add-Result '配置' 'FAIL' "配置文件不是合法 JSON: $cfgPath ($(Short $_.Exception.Message 160))"
  }
  if ($cfg) {
    $targetUrl = if ($env:FVTT_TARGET_URL) { [string]$env:FVTT_TARGET_URL } elseif ($cfg.targetUrl) { [string]$cfg.targetUrl } else { '' }
    $portRaw = if ($env:FVTT_CDP_PORT) { $env:FVTT_CDP_PORT } elseif ($cfg.cdpPort) { $cfg.cdpPort } else { 9333 }
    $pageProfile = if ($env:FVTT_PROFILE) { [string]$env:FVTT_PROFILE } elseif ($cfg.profile) { [string]$cfg.profile } else { 'foundry' }
    $mode = if ($env:FVTT_MODE) { [string]$env:FVTT_MODE } elseif ($cfg.mode) { [string]$cfg.mode } else { 'gm' }
    if ($mode -notin @('gm', 'pl')) { Add-Result '配置' 'FAIL' "mode 只能是 gm 或 pl: $mode" }
    $portOk = [int]::TryParse([string]$portRaw, [ref]$cdpPort)
    $uriOk = $false
    if ($targetUrl) {
      $u = $null
      if ([uri]::TryCreate($targetUrl, [UriKind]::Absolute, [ref]$u) -and ($u.Scheme -eq 'http' -or $u.Scheme -eq 'https')) { $uriOk = $true }
    }
    if (-not $targetUrl) {
      Add-Result '配置' 'FAIL' "配置里缺少 targetUrl: $cfgPath"
    } elseif (-not $uriOk) {
      Add-Result '配置' 'FAIL' "targetUrl 不是合法的 http(s) 绝对地址: $targetUrl"
    } elseif (-not $portOk -or $cdpPort -lt 1 -or $cdpPort -gt 65535) {
      Add-Result '配置' 'FAIL' "cdpPort 不合法: $portRaw"
    } else {
      Add-Result '配置' 'PASS' "targetUrl=$targetUrl  cdpPort=$cdpPort  profile=$pageProfile  mode=$mode  ($cfgPath)"
      if ($targetUrl -notmatch '/game(/?$|\?)') {
        Add-Result '配置' 'WARN' 'targetUrl 不带 /game：请确认它是进入游戏页的地址（通常以 /game 结尾）'
      }
    }
  }
}

# ---------- CDP / Foundry 只读探测 ----------
$canProbe = (-not $LocalOnly) -and $cliAvailable -and $targetUrl -and ($targetUrl -match '^https?://')
$base = @('--port', [string]$cdpPort, '--profile', $pageProfile, '--target-url', $targetUrl)
$diag = $null
$hasFoundryTab = $false

if ($LocalOnly) {
  Add-Result '连接' 'SKIP' '-LocalOnly：跳过 CDP/Foundry 探测'
} elseif (-not $canProbe) {
  Add-Result '连接' 'SKIP' '缺少 CLI 或有效配置，跳过 CDP/Foundry 探测'
} else {
  # 1) tabs
  try {
    $rt = Invoke-CliJson ($base + @('tabs')) $TimeoutSec
    if ($rt.Json -and $rt.Json.ok) {
      $tabs = @($rt.Json.data)
      $foundry = @($tabs | Where-Object { $_.foundryCandidate })
      $login = @($tabs | Where-Object { $_.foundryLoginCandidate })
      if ($foundry.Count -ge 1) {
        $hasFoundryTab = $true
        Add-Result 'CDP' 'PASS' ("调试 Chrome 可达，匹配 Foundry 标签页 {0} 个: {1}" -f $foundry.Count, (Short (($foundry | ForEach-Object { "$($_.title)" }) -join ' / ') 120))
      } elseif ($login.Count -ge 1) {
        $loginWho = if ($mode -eq 'pl') { '请玩家本人在其已登录的浏览器窗口里用玩家（非 GM）账号登录（不另开窗口、不换账号）' } else { '请在这个调试窗口里用 GM 账号自行登录' }
        Add-Result 'CDP' 'FAIL' ("页面停在登录页：{0}，然后重跑体检" -f $loginWho)
      } else {
        $pageTabs = @($tabs | Where-Object { $_.type -eq 'page' })
        $urls = @($pageTabs | ForEach-Object { $_.url }) | Select-Object -First 4
        Add-Result 'CDP' 'FAIL' ("调试 Chrome 可达，但没有匹配 targetUrl 的 Foundry 标签页（page 标签 {0} 个）。请在调试窗口打开 {1}；当前标签: {2}" -f $pageTabs.Count, $targetUrl, (Short ($urls -join ' | ') 200))
      }
    } else {
      $msg = if ($rt.Json -and $rt.Json.error) { "$($rt.Json.error.code): $($rt.Json.error.message)" } else { Short $rt.Raw 240 }
      $tabsHint = if ($mode -eq 'pl') { 'PL 模式不启动、不新建浏览器窗口：请确认玩家本人已登录的浏览器已开放调试端口 {0}（只监听 127.0.0.1）。' } else { '检查调试 Chrome 是否用 --remote-debugging-port={0} 启动、是否只监听 127.0.0.1。可运行 fvtt-launch-chrome.ps1。' }
      Add-Result 'CDP' 'FAIL' (("tabs 失败：{0}。" -f $msg) + ($tabsHint -f $cdpPort))
    }
  } catch {
    Add-Result 'CDP' 'FAIL' ("调用 arcanedesk-cli tabs 出错: " + (Short $_.Exception.Message 200))
  }

  # 2-PL) PL 模式：只用 --no-gm 可用的只读探测；绝不调用要求 GM 的 doctor / actor-*
  if ($hasFoundryTab -and $mode -eq 'pl') {
    try {
      $rw = Invoke-CliJson ($base + @('world-info', '--no-gm', '--timeout', '15000')) $TimeoutSec
      if ($rw.Json -and $rw.Json.ok -and $rw.Json.data) {
        $wi = $rw.Json.data
        $wUser = $wi.user; $wSys = $wi.system; $wWorld = $wi.world; $wMods = $wi.modules
        Add-Result 'Foundry' $(if ($wi.ready -eq $true) { 'PASS' } else { 'FAIL' }) ("ready={0}  Foundry={1}  系统={2} {3}  世界={4}" -f $wi.ready, $wi.foundryVersion, $wSys.id, $wSys.version, $wWorld.title)
        if ($wUser) {
          if ($wUser.isGM -eq $true) {
            Add-Result '账号' 'WARN' "当前用户 $($wUser.name) 是 GM（身份声明=PL）。不会因此拒绝：实际可写范围由 Foundry 账号权限决定；PL 流程通常面向非 GM 玩家。"
          } else {
            Add-Result '账号' 'PASS' "当前用户 $($wUser.name) 是玩家（非 GM）"
          }
        } else { Add-Result '账号' 'FAIL' 'world-info 未返回当前用户（页面可能还没登录/就绪）' }
        if ($wSys -and $wSys.id -eq 'dnd5e') { Add-Result '系统' 'PASS' '系统是 dnd5e' }
        else { Add-Result '系统' 'FAIL' '不是 dnd5e 世界（或系统尚未就绪）：本套件只支持 dnd5e' }
        if ($wMods -and $wMods.'midi-qol' -eq $true) {
          $mv = if ($wi.moduleVersions.'midi-qol') { " " + $wi.moduleVersions.'midi-qol' } else { '' }
          Add-Result 'midi-qol' 'PASS' ("检测到 MidiQOL{0}（PL 的一键执行依赖它）" -f $mv)
        } else { Add-Result 'midi-qol' 'WARN' '未检测到 midi-qol：PL 的「一键执行」不可用（监听/推荐/改卡仍可用）；请让 GM 处理模块。' }
        if ($wUser -and $wi.ready -eq $true) {
          $tmp = Join-Path ([IO.Path]::GetTempPath()) ('fvtt-plprobe-' + [guid]::NewGuid().ToString('N') + '.js')
          $oldDebug = $env:ARCANE_FVTT_DEBUG_EVAL; $oldOrigin = $env:ARCANE_FVTT_ORIGIN
          try {
            $probe = @'
const u = game.user || null;
const mine = (game.actors?.contents ?? Array.from(game.actors ?? [])).filter(a => a.isOwner === true).map(a => ({ name: a.name, type: a.type }));
return { ready: game.ready === true, user: u ? { id: u.id, name: u.name, isGM: u.isGM === true } : null, ownedActors: mine };
'@
            Set-Content -LiteralPath $tmp -Value $probe -Encoding UTF8
            $env:ARCANE_FVTT_DEBUG_EVAL = '1'
            $u2 = $null
            [void][uri]::TryCreate($targetUrl, [UriKind]::Absolute, [ref]$u2)
            $env:ARCANE_FVTT_ORIGIN = if ($cfg -and $cfg.origin) { [string]$cfg.origin } elseif ($u2) { $u2.GetLeftPart([UriPartial]::Authority) } else { '' }
            $rp = Invoke-CliJson ($base + @('debug-eval', '--script', "@$tmp", '--timeout', '20000')) $TimeoutSec
            if ($rp.Json -and $rp.Json.ok -and $rp.Json.data) {
              $pd = $rp.Json.data
              $owned = @($pd.ownedActors)
              $gmNote = if ($pd.user -and $pd.user.isGM -eq $true) { '（GM 账号可见/可编辑全部 Actor；实际范围以 Foundry 权限为准）' } else { '' }
              if ($owned.Count -gt 0) { Add-Result 'PL 角色' 'PASS' ("当前账号拥有 {0} 个 Actor: {1}{2}" -f $owned.Count, (Short (($owned | Select-Object -First 8 | ForEach-Object { "$($_.name)($($_.type))" }) -join '、') 160), $gmNote) }
              else { Add-Result 'PL 角色' 'WARN' '当前账号没有拥有任何 Actor：请让 GM 在权限里把您的角色卡设为 Owner（拥有者），或检查登录账号。' }
            } else {
              $m = if ($rp.Json -and $rp.Json.error) { "$($rp.Json.error.code): $($rp.Json.error.message)" } else { Short $rp.Raw 160 }
              Add-Result 'PL 角色' 'WARN' ("debug-eval 探测自己 Actor 失败（不影响连接判定）: " + $m)
            }
          } finally {
            Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue
            if ($null -eq $oldDebug) { Remove-Item Env:ARCANE_FVTT_DEBUG_EVAL -ErrorAction SilentlyContinue } else { $env:ARCANE_FVTT_DEBUG_EVAL = $oldDebug }
            if ($null -eq $oldOrigin) { Remove-Item Env:ARCANE_FVTT_ORIGIN -ErrorAction SilentlyContinue } else { $env:ARCANE_FVTT_ORIGIN = $oldOrigin }
          }
        }
      } else {
        $m = if ($rw.Json -and $rw.Json.error) { "$($rw.Json.error.code): $($rw.Json.error.message)" } else { Short $rw.Raw 200 }
        Add-Result 'world-info' 'FAIL' ("world-info --no-gm 失败：{0}" -f $m)
      }
    } catch {
      Add-Result 'world-info' 'FAIL' ('PL 探测出错: ' + (Short $_.Exception.Message 200))
    }
  } elseif ($hasFoundryTab) {
  # 2) doctor（注意：ok:false 可能只是缺 midi-qol，要看 diagnostics 各字段）
    try {
      $rd = Invoke-CliJson ($base + @('doctor', '--timeout', '15000')) $TimeoutSec
      if ($rd.Json -and $rd.Json.data -and $rd.Json.data.diagnostics) { $diag = $rd.Json.data.diagnostics }
      if (-not $diag) {
        $msg = if ($rd.Json -and $rd.Json.error) { "$($rd.Json.error.code): $($rd.Json.error.message)" } else { Short $rd.Raw 240 }
        Add-Result 'doctor' 'FAIL' ("doctor 没有返回诊断数据：{0}" -f $msg)
      } else {
        $sys = $diag.system; $world = $diag.world; $user = $diag.user; $mods = $diag.modules
        Add-Result 'Foundry' $(if ($diag.ready -eq $true) { 'PASS' } else { 'FAIL' }) ("ready={0}  Foundry={1}  系统={2} {3}  世界={4}" -f $diag.ready, $diag.foundryVersion, $(if ($sys) { $sys.id } else { '?' }), $(if ($sys) { $sys.version } else { '' }), $(if ($world) { $world.title } else { '?' }))
        if ($user) {
          if ($user.isGM -eq $true) { Add-Result '账号' 'PASS' "当前用户 $($user.name) 是 GM" }
          else { Add-Result '账号' 'FAIL' "当前用户 $($user.name) 不是 GM：只读类操作也许可用，但写操作会被拒绝。请在该调试窗口退出并换专用 GM 账号登录。" }
        } else { Add-Result '账号' 'FAIL' 'doctor 未返回当前用户（页面可能还没登录/就绪）' }
        if ($mods -and $mods.dnd5e -eq $true) { Add-Result '系统' 'PASS' '系统是 dnd5e' }
        else { Add-Result '系统' 'FAIL' '不是 dnd5e 世界（或系统尚未就绪）：本套件只支持 dnd5e' }
        if ($mods -and $mods.midiQol -eq $true) { Add-Result 'midi-qol' 'PASS' '检测到 MidiQOL（战斗类技能可用）' }
        else { Add-Result 'midi-qol' 'WARN' '未检测到 midi-qol：这不代表连接失败。战斗代操/副 DM/模板类技能不可用；备团、导入、翻译仍可用。' }
        if (-not $rd.Json.ok -and $diag.ready -eq $true -and $user -and $user.isGM -eq $true -and $mods -and $mods.dnd5e -eq $true -and -not ($mods.midiQol -eq $true)) {
          Add-Result '说明' 'INFO' 'doctor 整体返回 ok:false（退出码 1）只是因为缺 midi-qol；上面各字段才是判定依据'
        }
      }
    } catch {
      Add-Result 'doctor' 'FAIL' ('调用 arcanedesk-cli doctor 出错: ' + (Short $_.Exception.Message 200))
    }
  }

  # 3) world-info（需要 ready + GM；读模块开关/版本）
  if ($diag -and $diag.ready -eq $true -and $diag.user -and $diag.user.isGM -eq $true) {
    try {
      $rw = Invoke-CliJson ($base + @('world-info', '--timeout', '15000')) $TimeoutSec
      if ($rw.Json -and $rw.Json.ok -and $rw.Json.data) {
        $wm = $rw.Json.data.modules; $wv = $rw.Json.data.moduleVersions
        if ($wm) {
          $parts = @()
          foreach ($k in @('midi-qol', 'dae', 'times-up', 'socketlib', 'arcane-dnd5e-2014-automation')) {
            if ($wm.PSObject.Properties.Name -contains $k) {
              $on = $wm.$k
              $ver = if ($wv -and $wv.$k) { " " + $wv.$k } else { '' }
              $parts += ("{0}={1}{2}" -f $k, $(if ($on) { 'on' } else { 'off' }), $ver)
            }
          }
          Add-Result '模块' 'INFO' ("world-info: " + ($parts -join '  '))
        }
      } else {
        $m = if ($rw.Json -and $rw.Json.error) { "$($rw.Json.error.code): $($rw.Json.error.message)" } else { Short $rw.Raw 160 }
        Add-Result '模块' 'WARN' ("world-info 未返回模块信息（可忽略）: " + $m)
      }
    } catch {
      Add-Result '模块' 'WARN' ('world-info 调用出错（可忽略）: ' + (Short $_.Exception.Message 160))
    }

    # 4) 只读模块清单（debug-eval）
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('fvtt-probe-' + [guid]::NewGuid().ToString('N') + '.js')
    $oldDebug = $env:ARCANE_FVTT_DEBUG_EVAL
    $oldOrigin = $env:ARCANE_FVTT_ORIGIN
    try {
      $probe = @'
const all = game.modules?.contents ?? Array.from(game.modules ?? []);
const active = all.filter(m => m.active).map(m => ({ id: m.id, version: m.version ?? null }));
return { foundry: game.version ?? null, activeModules: active };
'@
      Set-Content -LiteralPath $tmp -Value $probe -Encoding UTF8
      $env:ARCANE_FVTT_DEBUG_EVAL = '1'
      $u = $null
      [void][uri]::TryCreate($targetUrl, [UriKind]::Absolute, [ref]$u)
      $env:ARCANE_FVTT_ORIGIN = if ($cfg -and $cfg.origin) { [string]$cfg.origin } elseif ($u) { $u.GetLeftPart([UriPartial]::Authority) } else { '' }
      $rm = Invoke-CliJson ($base + @('debug-eval', '--script', "@$tmp", '--timeout', '20000')) $TimeoutSec
      if ($rm.Json -and $rm.Json.ok -and $rm.Json.data) {
        $activeMods = @($rm.Json.data.activeModules)
        $ids = @($activeMods | ForEach-Object { [string]$_.id })
        $want = [ordered]@{
          'midi-qol'    = '战斗代操/副DM'
          'dae'         = 'DAE effect'
          'times-up'    = '到期自动化'
          'ActiveAuras' = '光环'
          'auraeffects' = '光环(备选)'
          'plutonium'   = 'Plutonium 导入/布怪'
          'babele'      = 'Babele 中文化'
        }
        $have = @(); $miss = @()
        foreach ($k in $want.Keys) {
          $m = $activeMods | Where-Object { $_.id -eq $k } | Select-Object -First 1
          if ($m) { $have += ("{0} {1}" -f $k, $m.version) } else { $miss += ($k + '(' + $want[$k] + ')') }
        }
        Add-Result '模块清单' 'INFO' ("active {0} 个；已启用: {1}" -f $activeMods.Count, $(if ($have.Count) { $have -join ', ' } else { '（无关注模块）' }))
        Add-Result '可选模块' 'INFO' ("未启用: " + $(if ($miss.Count) { $miss -join ', ' } else { '无（关注模块全在）' }))
      } else {
        $m = if ($rm.Json -and $rm.Json.error) { "$($rm.Json.error.code): $($rm.Json.error.message)" } else { Short $rm.Raw 160 }
        Add-Result '模块清单' 'WARN' ("debug-eval 读模块清单失败（可忽略，不影响连接判定）: " + $m)
      }
    } catch {
      Add-Result '模块清单' 'WARN' ('读模块清单出错（可忽略）: ' + (Short $_.Exception.Message 160))
    } finally {
      Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue
      if ($null -eq $oldDebug) { Remove-Item Env:ARCANE_FVTT_DEBUG_EVAL -ErrorAction SilentlyContinue } else { $env:ARCANE_FVTT_DEBUG_EVAL = $oldDebug }
      if ($null -eq $oldOrigin) { Remove-Item Env:ARCANE_FVTT_ORIGIN -ErrorAction SilentlyContinue } else { $env:ARCANE_FVTT_ORIGIN = $oldOrigin }
    }
  } elseif (-not $LocalOnly -and $canProbe) {
    if ($mode -eq 'pl') { Add-Result '模块' 'SKIP' 'PL 模式：跳过 GM 专用的 doctor/模块探测（PL 的只读探测见上）' }
    else { Add-Result '模块' 'SKIP' 'doctor 未通过（未 ready 或非 GM），跳过模块探测' }
  }
}

# ---------- 结论 ----------
$fails = @($script:Results | Where-Object { $_.Status -eq 'FAIL' })
$warns = @($script:Results | Where-Object { $_.Status -eq 'WARN' })
$ok = ($fails.Count -eq 0)
if ($ok) {
  if ($LocalOnly) {
    Add-Result '结论' 'PASS' ("本机环境检查通过（-LocalOnly：未连接 Foundry，未验证接入）。WARN {0} 项。" -f $warns.Count)
  } else {
    Add-Result '结论' 'PASS' ("接入体检通过（WARN {0} 项，按需处理）。下一步：让用户挑一件只读的事开始。" -f $warns.Count)
  }
} else {
  Add-Result '结论' 'FAIL' ("{0} 项 FAIL，先按上面的提示处理再重跑本脚本。" -f $fails.Count)
}

if ($Json) {
  [pscustomobject]@{
    ok         = $ok
    configPath = $cfgPath
    config     = [pscustomobject]@{ targetUrl = $targetUrl; cdpPort = $cdpPort; profile = $pageProfile; mode = $mode }
    results    = @($script:Results)
  } | ConvertTo-Json -Depth 10
  if ($ok) { exit 0 } else { exit 1 }
}

Write-Output ''
Write-Output ("== FVTT 接入体检  {0} ==" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
foreach ($r in $script:Results) {
  $tag = switch ($r.Status) { 'PASS' { '[ OK ]' } 'WARN' { '[WARN]' } 'FAIL' { '[FAIL]' } 'SKIP' { '[SKIP]' } default { '[INFO]' } }
  Write-Output ("{0} {1}: {2}" -f $tag, $r.Area, $r.Detail)
}
Write-Output ''
if ($ok) { Write-Output '体检通过。' } else { Write-Output '体检未通过：看上面的 FAIL 项。' }
if ($ok) { exit 0 } else { exit 1 }

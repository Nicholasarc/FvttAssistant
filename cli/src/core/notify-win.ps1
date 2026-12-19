<#
  Modern flat bottom-right desktop toast notification for FVTT PL Mode (Windows WPF, non-blocking).
  Invoked detached by cli/src/core/notify.ts (powershell.exe -NoProfile -STA -WindowStyle Hidden -File ...).
  Supports UTF-8 Base64 parameters (-TitleB64 / -BodyB64 / -TagB64) so Chinese text never garbles across PS 5.1 / PS 7.
#>
param(
  [string]$Title = '',
  [string]$Body = '',
  [string]$Tag = 'FVTT Assistant',
  [string]$TitleB64 = '',
  [string]$BodyB64 = '',
  [string]$TagB64 = '',
  [string]$MatchTitleB64 = '',
  [string]$RecId = '',
  [string]$OptionsJsonB64 = '',
  [string]$SelectionFile = '',
  [ValidateSet('on_deck', 'my_turn', 'info')][string]$Kind = 'on_deck',
  [int]$DurationMs = 30000,
  [double]$TargetRmsDb = -14.0,
  [switch]$Silent
)
$ErrorActionPreference = 'Stop'

function Decode-Utf8B64([string]$b64, [string]$fallback) {
  if ($b64) { return [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b64)) }
  return $fallback
}

$titleText = Decode-Utf8B64 $TitleB64 $Title
$bodyText = Decode-Utf8B64 $BodyB64 $Body
$tagText = Decode-Utf8B64 $TagB64 $Tag
$matchTitle = Decode-Utf8B64 $MatchTitleB64 ''
$optionsJson = Decode-Utf8B64 $OptionsJsonB64 ''
$panelOptions = @()
if ($optionsJson) {
  try {
    $parsedOpts = $optionsJson | ConvertFrom-Json
    if ($parsedOpts -is [System.Array]) { $panelOptions = $parsedOpts }
    elseif ($null -ne $parsedOpts) { $panelOptions = @($parsedOpts) }
  } catch { $panelOptions = @() }
}
$hasPanel = $panelOptions.Count -gt 0
$winWidth = if ($hasPanel) { 420 } else { 360 }
if (-not $titleText) { $titleText = 'Your turn is coming up' }

$accentHex = switch ($Kind) {
  'my_turn' { '#10B981' }
  'on_deck' { '#F59E0B' }
  default   { '#3B82F6' }
}

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Windows.Forms

Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class FvttWin32Toast {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll")]
  public static extern int GetWindowTextLength(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

  public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  public const uint SWP_NOSIZE = 0x0001;
  public const uint SWP_NOMOVE = 0x0002;
  public const uint SWP_NOACTIVATE = 0x0010;
  public const uint SWP_SHOWWINDOW = 0x0040;

  public static IntPtr FindFoundryWindow(string preferredTitle) {
    IntPtr exactMatch = IntPtr.Zero;
    IntPtr fallbackMatch = IntPtr.Zero;
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      int len = GetWindowTextLength(hWnd);
      if (len <= 0) return true;
      StringBuilder sb = new StringBuilder(len + 1);
      GetWindowText(hWnd, sb, sb.Capacity);
      string title = sb.ToString();
      if (!string.IsNullOrEmpty(preferredTitle) && title.IndexOf(preferredTitle, StringComparison.OrdinalIgnoreCase) >= 0) {
        exactMatch = hWnd;
        return false;
      }
      if (fallbackMatch == IntPtr.Zero &&
          (title.IndexOf("Foundry Virtual Tabletop", StringComparison.OrdinalIgnoreCase) >= 0 ||
           title.IndexOf("Foundry VTT", StringComparison.OrdinalIgnoreCase) >= 0)) {
        fallbackMatch = hWnd;
      }
      return true;
    }, IntPtr.Zero);
    return exactMatch != IntPtr.Zero ? exactMatch : fallbackMatch;
  }
}

public static class FvttWavBoost {
  public static byte[] NormalizePcm16(byte[] raw, double targetRmsDb) {
    if (raw == null || raw.Length < 44) return raw;
    if (Encoding.ASCII.GetString(raw, 0, 4) != "RIFF" || Encoding.ASCII.GetString(raw, 8, 4) != "WAVE") return raw;
    int pos = 12, audioFmt = 0, bits = 0, dataStart = -1, dataLen = 0;
    while (pos + 8 <= raw.Length) {
      string cid = Encoding.ASCII.GetString(raw, pos, 4);
      int clen = BitConverter.ToInt32(raw, pos + 4);
      if (clen < 0) break;
      if (cid == "fmt " && pos + 24 <= raw.Length) {
        audioFmt = BitConverter.ToInt16(raw, pos + 8);
        bits = BitConverter.ToInt16(raw, pos + 22);
      } else if (cid == "data") {
        dataStart = pos + 8;
        dataLen = Math.Min(clen, raw.Length - dataStart);
        break;
      }
      pos += 8 + clen + (clen & 1);
    }
    if (audioFmt != 1 || bits != 16 || dataStart < 0 || dataLen < 2) return raw;
    int end = dataStart + dataLen - (dataLen & 1);
    double sumSq = 0;
    int activeCount = 0;
    for (int i = dataStart; i < end; i += 2) {
      double s = BitConverter.ToInt16(raw, i) / 32767.0;
      if (Math.Abs(s) > 0.005) { sumSq += s * s; activeCount++; }
    }
    if (activeCount == 0) return raw;
    double curRms = Math.Sqrt(sumSq / activeCount);
    double targetRms = Math.Pow(10.0, targetRmsDb / 20.0);
    double gain = Math.Min(10.0, Math.Max(1.0, targetRms / Math.Max(1e-5, curRms)));
    byte[] outBytes = (byte[])raw.Clone();
    for (int i = dataStart; i < end; i += 2) {
      double s = (BitConverter.ToInt16(raw, i) / 32767.0) * gain;
      double limited = Math.Tanh(s * 1.15) / Math.Tanh(1.15) * 0.96;
      int v = (int)Math.Round(limited * 32767.0);
      if (v > 32767) v = 32767;
      else if (v < -32767) v = -32767;
      outBytes[i] = (byte)(v & 0xFF);
      outBytes[i + 1] = (byte)((v >> 8) & 0xFF);
    }
    return outBytes;
  }
}
"@

$player = $null
$wavStream = $null
if (-not $Silent) {
  try {
    $wavName = switch ($Kind) {
      'my_turn' { 'Ring06.wav' }
      'on_deck' { 'Ring06.wav' }
      default   { 'Ring06.wav' }
    }
    $wavPath = Join-Path $env:WINDIR ("Media\" + $wavName)
    if (Test-Path -LiteralPath $wavPath) {
      $boosted = [FvttWavBoost]::NormalizePcm16([System.IO.File]::ReadAllBytes($wavPath), $TargetRmsDb)
      $wavStream = New-Object System.IO.MemoryStream(,$boosted)
      $player = New-Object System.Media.SoundPlayer $wavStream
      $player.Play()
    } else {
      [System.Media.SystemSounds]::Asterisk.Play()
    }
  } catch { }
}

$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        Topmost="True" ShowInTaskbar="False" ShowActivated="False"
        ResizeMode="NoResize" SizeToContent="Height" Width="$winWidth"
        UseLayoutRounding="True" SnapsToDevicePixels="True"
        TextOptions.TextFormattingMode="Display" TextOptions.TextRenderingMode="ClearType">
  <Border Margin="12" CornerRadius="12" Background="#F4181C24" BorderBrush="#26FFFFFF" BorderThickness="1">
    <Border.Effect>
      <DropShadowEffect Color="#000000" BlurRadius="18" ShadowDepth="4" Opacity="0.45"/>
    </Border.Effect>
    <Grid>
      <Grid.ColumnDefinitions>
        <ColumnDefinition Width="4"/>
        <ColumnDefinition Width="*"/>
      </Grid.ColumnDefinitions>
      <Border Grid.Column="0" Background="$accentHex" CornerRadius="12,0,0,12"/>
      <Grid Grid.Column="1" Margin="14,12,12,13">
        <Grid.RowDefinitions>
          <RowDefinition Height="Auto"/>
          <RowDefinition Height="Auto"/>
          <RowDefinition Height="Auto"/>
          <RowDefinition Height="Auto"/>
        </Grid.RowDefinitions>
        <Grid Grid.Row="0" Margin="0,0,0,4">
          <Grid.ColumnDefinitions>
            <ColumnDefinition Width="*"/>
            <ColumnDefinition Width="Auto"/>
          </Grid.ColumnDefinitions>
          <TextBlock x:Name="TagText" Grid.Column="0" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="11"
                     Foreground="$accentHex" FontWeight="SemiBold" VerticalAlignment="Center" Opacity="0.95"/>
          <Button x:Name="CloseBtn" Grid.Column="1" Content="&#x2715;" Width="22" Height="22"
                  Background="Transparent" Foreground="#94A3B8" BorderThickness="0"
                  FontSize="11" Cursor="Hand" Padding="0" HorizontalContentAlignment="Center" VerticalContentAlignment="Center">
            <Button.Template>
              <ControlTemplate TargetType="Button">
                <Border x:Name="Bd" Background="{TemplateBinding Background}" CornerRadius="6">
                  <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
                </Border>
                <ControlTemplate.Triggers>
                  <Trigger Property="IsMouseOver" Value="True">
                    <Setter TargetName="Bd" Property="Background" Value="#22FFFFFF"/>
                    <Setter Property="Foreground" Value="#F8FAFC"/>
                  </Trigger>
                </ControlTemplate.Triggers>
              </ControlTemplate>
            </Button.Template>
          </Button>
        </Grid>
        <TextBlock x:Name="TitleText" Grid.Row="1" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="14"
                   FontWeight="SemiBold" Foreground="#F8FAFC" TextWrapping="Wrap" Margin="0,0,8,4"/>
        <TextBlock x:Name="BodyText" Grid.Row="2" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="12"
                   Foreground="#94A3B8" TextWrapping="Wrap" LineHeight="18"/>
        <StackPanel x:Name="OptionsPanel" Grid.Row="3" Margin="0,10,0,0" Visibility="Collapsed"/>
      </Grid>
    </Grid>
  </Border>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader ([xml]$xaml)
$win = [Windows.Markup.XamlReader]::Load($reader)

$tagEl = $win.FindName('TagText')
$titleEl = $win.FindName('TitleText')
$bodyEl = $win.FindName('BodyText')
$closeBtn = $win.FindName('CloseBtn')
$optionsPanel = $win.FindName('OptionsPanel')
$script:panelOutcome = 'dismissed'
$script:selectedOption = ''

$tagEl.Text = $tagText
$titleEl.Text = $titleText
if ($bodyText) {
  $bodyEl.Text = $bodyText
} else {
  $bodyEl.Visibility = 'Collapsed'
}

if ($hasPanel) {
  $optionsPanel.Visibility = 'Visible'
  foreach ($opt in $panelOptions) {
    $optId = [string]$opt.id
    $optLabel = [string]$opt.label
    $optSub = if ($opt.sub) { [string]$opt.sub } else { '' }
    $isExec = ($opt.executable -eq $true)

    $btn = New-Object System.Windows.Controls.Button
    $btn.Margin = New-Object System.Windows.Thickness(0, 0, 0, 6)
    $btn.Padding = New-Object System.Windows.Thickness(10, 8, 10, 8)
    $btn.HorizontalContentAlignment = 'Stretch'
    $btn.Cursor = if ($isExec) { 'Hand' } else { 'Arrow' }
    $btn.Background = if ($isExec) { [System.Windows.Media.BrushConverter]::new().ConvertFromString('#1E293B') } else { [System.Windows.Media.BrushConverter]::new().ConvertFromString('#141821') }
    $btn.BorderBrush = if ($isExec) { [System.Windows.Media.BrushConverter]::new().ConvertFromString($accentHex) } else { [System.Windows.Media.BrushConverter]::new().ConvertFromString('#334155') }
    $btn.BorderThickness = New-Object System.Windows.Thickness(1)
    $btn.Tag = $optId

    $sp = New-Object System.Windows.Controls.StackPanel
    $headLine = New-Object System.Windows.Controls.TextBlock
    $headLine.FontFamily = New-Object System.Windows.Media.FontFamily('Microsoft YaHei UI, Segoe UI')
    $headLine.FontSize = 12.5
    $headLine.FontWeight = 'SemiBold'
    $headLine.Foreground = if ($isExec) { [System.Windows.Media.Brushes]::White } else { [System.Windows.Media.BrushConverter]::new().ConvertFromString('#94A3B8') }
    $badge = if ($isExec) { "[$optId] " } else { "[$optId · 手动] " }
    $headLine.Text = $badge + $optLabel
    $headLine.TextWrapping = 'Wrap'
    [void]$sp.Children.Add($headLine)

    if ($optSub) {
      $subLine = New-Object System.Windows.Controls.TextBlock
      $subLine.FontFamily = New-Object System.Windows.Media.FontFamily('Microsoft YaHei UI, Segoe UI')
      $subLine.FontSize = 11
      $subLine.Foreground = [System.Windows.Media.BrushConverter]::new().ConvertFromString('#94A3B8')
      $subLine.Text = $optSub
      $subLine.TextWrapping = 'Wrap'
      $subLine.Margin = New-Object System.Windows.Thickness(0, 2, 0, 0)
      [void]$sp.Children.Add($subLine)
    }

    $btn.Content = $sp
    $tmplXaml = @"
<ControlTemplate xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" TargetType="Button">
  <Border x:Name="Bd" Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}" BorderThickness="{TemplateBinding BorderThickness}" CornerRadius="8" Padding="{TemplateBinding Padding}">
    <ContentPresenter HorizontalAlignment="{TemplateBinding HorizontalContentAlignment}" VerticalAlignment="Center"/>
  </Border>
  <ControlTemplate.Triggers>
    <Trigger Property="IsMouseOver" Value="True">
      <Setter TargetName="Bd" Property="Background" Value="#263549"/>
    </Trigger>
  </ControlTemplate.Triggers>
</ControlTemplate>
"@
    $btn.Template = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader ([xml]$tmplXaml)))

    if ($isExec) {
      $capturedId = $optId
      $btn.Add_Click({
        $script:selectedOption = $this.Tag
        $script:panelOutcome = 'selected'
        if ($SelectionFile) {
          try {
            $payload = @{ recId = $RecId; optionId = $script:selectedOption; selectedAt = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress
            Set-Content -LiteralPath $SelectionFile -Value $payload -Encoding utf8
          } catch { }
        }
        $win.Close()
      })
    } else {
      $btn.IsEnabled = $false
      $btn.Opacity = 0.72
    }
    [void]$optionsPanel.Children.Add($btn)
  }
}

$closeBtn.Add_Click({ $script:panelOutcome = 'dismissed'; $win.Close() })
if (-not $hasPanel) {
  $win.Add_MouseLeftButtonUp({ $script:panelOutcome = 'dismissed'; $win.Close() })
}

$win.Add_Loaded({
  try {
    # 1. 优先定位 Foundry VTT 窗口所在的显示器
    $scr = $null
    $fvttHwnd = [FvttWin32Toast]::FindFoundryWindow($matchTitle)
    if ($fvttHwnd -ne [IntPtr]::Zero) {
      try { $scr = [System.Windows.Forms.Screen]::FromHandle($fvttHwnd) } catch { $scr = $null }
    }
    # 2. 找不到 Foundry 窗口时回退到当前前台窗口 / 鼠标所在屏幕 / 主屏
    if (-not $scr) {
      $fg = [FvttWin32Toast]::GetForegroundWindow()
      if ($fg -ne [IntPtr]::Zero) {
        try { $scr = [System.Windows.Forms.Screen]::FromHandle($fg) } catch { $scr = $null }
      }
    }
    if (-not $scr) {
      try { $scr = [System.Windows.Forms.Screen]::FromPoint([System.Windows.Forms.Cursor]::Position) } catch { $scr = $null }
    }
    if (-not $scr) { $scr = [System.Windows.Forms.Screen]::PrimaryScreen }

    $waPx = $scr.WorkingArea
    $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper $win).Handle
    $rect = New-Object FvttWin32Toast+RECT
    if ($hwnd -ne [IntPtr]::Zero -and [FvttWin32Toast]::GetWindowRect($hwnd, [ref]$rect)) {
      $wPx = [Math]::Max(1, $rect.Right - $rect.Left)
      $hPx = [Math]::Max(1, $rect.Bottom - $rect.Top)
      $xPx = $waPx.Right - $wPx - 10
      $yPx = $waPx.Bottom - $hPx - 10
      [void][FvttWin32Toast]::SetWindowPos(
        $hwnd,
        [FvttWin32Toast]::HWND_TOPMOST,
        $xPx, $yPx, 0, 0,
        ([FvttWin32Toast]::SWP_NOSIZE -bor [FvttWin32Toast]::SWP_NOACTIVATE -bor [FvttWin32Toast]::SWP_SHOWWINDOW)
      )
    } else {
      $workArea = [System.Windows.SystemParameters]::WorkArea
      $win.Left = $workArea.Right - $win.ActualWidth - 8
      $win.Top = $workArea.Bottom - $win.ActualHeight - 8
    }
  } catch {
    $workArea = [System.Windows.SystemParameters]::WorkArea
    $win.Left = $workArea.Right - $win.ActualWidth - 8
    $win.Top = $workArea.Bottom - $win.ActualHeight - 8
  }
})

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds([Math]::Max(1500, $DurationMs))
$timer.Add_Tick({
  $timer.Stop()
  $script:panelOutcome = 'timeout'
  $win.Close()
})
$timer.Start()

$win.Add_Closed({
  if ($player) { try { $player.Stop(); $player.Dispose() } catch { } }
  if ($wavStream) { try { $wavStream.Dispose() } catch { } }
})
[void]$win.ShowDialog()
if ($hasPanel) {
  if ($script:panelOutcome -eq 'selected' -and $script:selectedOption) {
    Write-Output ("PL_PANEL_SELECT rec={0} option={1}" -f $RecId, $script:selectedOption)
  } elseif ($script:panelOutcome -eq 'timeout') {
    Write-Output ("PL_PANEL_TIMEOUT rec={0}" -f $RecId)
  } else {
    Write-Output ("PL_PANEL_DISMISSED rec={0}" -f $RecId)
  }
}

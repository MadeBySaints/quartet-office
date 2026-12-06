# Exercises the 2.4.1 -> 3.0 upgrade on a clean Windows runner.
#
# Fixture: five HKCU uninstall keys (Office, Docs, Sheets, Slides, Photos) whose
# UninstallString points at a stub that records its arguments, removes its own
# key, and deletes the fixture profile unless /KEEP_APP_DATA arrived. A sixth
# "Quartet Office 3.0.0" decoy proves the version guard never runs v3's own
# uninstaller. The real setup is then run twice: once through the interactive
# page (UI Automation checks the checked cleanup box) and once silently (/S).
#
# CI-only: it writes to HKCU, the Start Menu and a fixture profile.

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

if ($env:CI -ne "true") {
  throw "This script installs into the real Start Menu and HKCU. Run it on a disposable Windows runner with CI=true."
}

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$manifest = Get-Content (Join-Path $root "package.json") -Raw | ConvertFrom-Json
$version = $manifest.version
$name = "Quartet Office"
$exeName = $name + ".exe"
$formats = @(
  @{ Ext = "docx"; ProgId = "Quartet.Docs.Document" },
  @{ Ext = "xlsx"; ProgId = "Quartet.Sheets.Workbook" },
  @{ Ext = "pptx"; ProgId = "Quartet.Slides.Presentation" }
)

$base = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$fixtureRoot = Join-Path $base "quartet-upgrade-fixture"
$fixtureProfile = Join-Path $fixtureRoot "profile"
$sentinel = Join-Path $fixtureProfile "sentinel.txt"
$installRoot = Join-Path $base "quartet-upgrade-install"
$installDir = Join-Path $installRoot "office"
$profileDir = Join-Path $env:APPDATA "Quartet Office"
$startMenu = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Quartet Office"
$startShortcut = Join-Path $startMenu ($name + ".lnk")
$desktop = [Environment]::GetFolderPath("Desktop")
$desktopShortcut = Join-Path $desktop ($name + ".lnk")
$setup = Join-Path $root ("dist\installers\office\" + $name + " Setup " + $version + ".exe")
$shell = New-Object -ComObject WScript.Shell
$uninstallRoot = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall"

$legacyApps = @(
  @{ Label = "Quartet Office"; Version = "2.4.1"; Key = "QuartetFixtureOffice" },
  @{ Label = "Quartet Docs"; Version = "2.4.1"; Key = "QuartetFixtureDocs" },
  @{ Label = "Quartet Sheets"; Version = "2.4.1"; Key = "QuartetFixtureSheets" },
  @{ Label = "Quartet Slides"; Version = "2.4.1"; Key = "QuartetFixtureSlides" },
  @{ Label = "Quartet Photos"; Version = "2.4.1"; Key = "QuartetFixturePhotos" }
)
$decoy = @{ Label = "Quartet Office"; Version = "3.0.0"; Key = "QuartetFixtureOffice3" }

function Assert-True {
  param([bool]$Condition, [string]$Message)
  if (-not $Condition) { throw $Message }
}

function Wait-Until {
  param([scriptblock]$Condition, [int]$Seconds, [string]$Message)
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    if (& $Condition) { return }
    Start-Sleep -Milliseconds 500
  }
  throw $Message
}

function Remove-PathIfPresent {
  param([string]$Path)
  if (Test-Path $Path) { Remove-Item -Path $Path -Recurse -Force -ErrorAction SilentlyContinue }
}

function Stop-Quartet {
  $left = @(Get-Process -Name "Quartet*" -ErrorAction SilentlyContinue)
  foreach ($process in $left) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue }
}

# --------------------------------------------------------------- clean state

$running = @(Get-Process -Name "Quartet*" -ErrorAction SilentlyContinue)
Assert-True ($running.Count -eq 0) ("Close Quartet before running: " + (($running | ForEach-Object { $_.ProcessName }) -join ", "))
Assert-True (-not (Test-Path $profileDir)) ("Refusing to run: " + $profileDir + " already exists. Use a clean Windows profile.")
Assert-True (-not (Test-Path $startMenu)) ("Refusing to run: " + $startMenu + " already exists. Use a clean Windows profile.")
Assert-True (-not (Test-Path $desktopShortcut)) ("Refusing to run: the " + $name + " desktop shortcut already exists. Use a clean Windows profile.")
Assert-True (-not (Test-Path $installDir)) ("Refusing to run: " + $installDir + " already exists.")
foreach ($format in $formats) {
  $progId = $format.ProgId
  Assert-True (-not (Test-Path ("HKCU:\Software\Classes\" + $progId))) ("Refusing to run: the " + $progId + " ProgID already exists.")
  $openWith = "HKCU:\Software\Classes\." + $format.Ext + "\OpenWithProgids"
  Assert-True ($null -eq (Get-ItemProperty -Path $openWith -Name $progId -ErrorAction SilentlyContinue)) ("Refusing to run: the " + $progId + " Open With entry already exists.")
}
Assert-True (Test-Path $setup) ("Missing installer: " + $setup)
Assert-True ($installDir -notmatch "\s") ("NSIS /D path must not contain spaces: " + $installDir)

# ------------------------------------------------------------------- stubs

Remove-PathIfPresent $fixtureRoot
Remove-PathIfPresent $installRoot
New-Item -ItemType Directory -Path $fixtureRoot, $fixtureProfile, $installRoot -Force | Out-Null
Set-Content -Path $sentinel -Value "keep-me" -NoNewline -Encoding ascii

$csc = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
Assert-True (Test-Path $csc) ("Missing C# compiler: " + $csc)
$stubSource = @'
using System;
using System.IO;
using Microsoft.Win32;

class Stub
{
    static int Main(string[] args)
    {
        var dir = AppDomain.CurrentDomain.BaseDirectory;
        File.AppendAllText(Path.Combine(dir, "invoked.txt"), string.Join(" ", args) + Environment.NewLine);

        var profile = Environment.GetEnvironmentVariable("QUARTET_FIXTURE_PROFILE");
        if (!string.IsNullOrEmpty(profile) && Array.IndexOf(args, "/KEEP_APP_DATA") < 0)
        {
            try { Directory.Delete(profile, true); } catch { }
        }

        var keyFile = Path.Combine(dir, "key.txt");
        if (File.Exists(keyFile))
        {
            var key = File.ReadAllText(keyFile).Trim();
            try { Registry.CurrentUser.DeleteSubKeyTree(key, false); } catch { }
        }
        return 0;
    }
}
'@
$stubCs = Join-Path $fixtureRoot "stub.cs"
$stubExe = Join-Path $fixtureRoot "stub.exe"
Set-Content -Path $stubCs -Value $stubSource -Encoding UTF8
& $csc /nologo /target:winexe /out:$stubExe $stubCs | Out-Null
Assert-True ($LASTEXITCODE -eq 0 -and (Test-Path $stubExe)) "The stub uninstaller did not compile."

function New-LegacyFixture {
  param([string]$Label, [string]$VersionText, [string]$KeyName)
  $dir = Join-Path $fixtureRoot ($KeyName)
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  Copy-Item -Path $stubExe -Destination (Join-Path $dir "stub.exe")
  $keyPath = "Software\Microsoft\Windows\CurrentVersion\Uninstall\" + $KeyName
  Set-Content -Path (Join-Path $dir "key.txt") -Value $keyPath -NoNewline -Encoding ascii
  $registry = "HKCU:\" + $keyPath
  New-Item -Path $registry -Force | Out-Null
  Set-ItemProperty -Path $registry -Name "DisplayName" -Value ($Label + " " + $VersionText)
  Set-ItemProperty -Path $registry -Name "DisplayVersion" -Value $VersionText
  Set-ItemProperty -Path $registry -Name "UninstallString" -Value ('"' + (Join-Path $dir "stub.exe") + '"')
  Set-ItemProperty -Path $registry -Name "InstallLocation" -Value $dir
  return $dir
}

function Reset-Fixture {
  foreach ($app in $legacyApps + @($decoy)) {
    Remove-PathIfPresent ($uninstallRoot + "\" + $app.Key)
  }
  Remove-PathIfPresent $fixtureRoot
  Remove-PathIfPresent $installRoot
  New-Item -ItemType Directory -Path $fixtureRoot, $fixtureProfile, $installRoot -Force | Out-Null
  Set-Content -Path $sentinel -Value "keep-me" -NoNewline -Encoding ascii
  Set-Content -Path $stubCs -Value $stubSource -Encoding UTF8
  & $csc /nologo /target:winexe /out:$stubExe $stubCs | Out-Null
  Assert-True ($LASTEXITCODE -eq 0 -and (Test-Path $stubExe)) "The stub uninstaller did not recompile."
  foreach ($app in $legacyApps) {
    New-LegacyFixture -Label $app.Label -VersionText $app.Version -KeyName $app.Key | Out-Null
  }
  New-LegacyFixture -Label $decoy.Label -VersionText $decoy.Version -KeyName $decoy.Key | Out-Null
}

# --------------------------------------------------------------- assertions

function Assert-Associations {
  param([string]$Exe)
  foreach ($format in $formats) {
    $progId = $format.ProgId
    $openWith = "HKCU:\Software\Classes\." + $format.Ext + "\OpenWithProgids"
    Wait-Until { $null -ne (Get-ItemProperty -Path $openWith -Name $progId -ErrorAction SilentlyContinue) } 30 ("." + $format.Ext + " Open With entry was not registered")
    Assert-True (Test-Path ("HKCU:\Software\Classes\" + $progId)) ("Missing " + $progId)
    $command = (Get-ItemProperty -Path ("HKCU:\Software\Classes\" + $progId + "\shell\open\command") -ErrorAction SilentlyContinue)."(default)"
    Assert-True ($command -and ($command -like ('"' + $Exe + '" "%1"'))) ("." + $format.Ext + " points at '" + $command + "'")
  }
}

function Assert-LegacyRan {
  param([bool]$ExpectDecoy)
  foreach ($app in $legacyApps) {
    $dir = Join-Path $fixtureRoot $app.Key
    $log = Join-Path $dir "invoked.txt"
    Assert-True (Test-Path $log) ("The " + $app.Label + " stub did not run")
    $text = Get-Content $log -Raw
    Assert-True ($text -match [regex]::Escape("/KEEP_APP_DATA")) ("The " + $app.Label + " stub did not receive /KEEP_APP_DATA")
    Assert-True ($text -match [regex]::Escape("_?=")) ("The " + $app.Label + " stub did not run in place")
    Assert-True (-not (Test-Path ($uninstallRoot + "\" + $app.Key))) ("The " + $app.Label + " uninstall key survived")
  }
  $decoyLog = Join-Path (Join-Path $fixtureRoot $decoy.Key) "invoked.txt"
  if ($ExpectDecoy) {
    Assert-True (Test-Path $decoyLog) ("The 3.0.0 decoy should not run; the version guard failed")
  } else {
    Assert-True (-not (Test-Path $decoyLog)) ("The 3.0.0 decoy ran; the version guard failed")
    Assert-True (Test-Path ($uninstallRoot + "\" + $decoy.Key)) ("The 3.0.0 decoy key was removed")
  }
}

function Assert-Profile {
  Assert-True (Test-Path $sentinel) ("The upgrade removed " + $fixtureProfile)
  Assert-True ((Get-Content $sentinel -Raw).Trim() -eq "keep-me") ("The upgrade changed " + $sentinel)
}

function Assert-Uninstalled {
  Wait-Until { -not (Test-Path (Join-Path $installDir $exeName)) } 60 ($name + " executable survived uninstall")
  Wait-Until { -not (Test-Path $startShortcut) } 30 ($name + " Start Menu shortcut survived uninstall")
  Wait-Until { -not (Test-Path $desktopShortcut) } 30 ($name + " desktop shortcut survived uninstall")
  foreach ($format in $formats) {
    $progId = $format.ProgId
    $openWith = "HKCU:\Software\Classes\." + $format.Ext + "\OpenWithProgids"
    Wait-Until { $null -eq (Get-ItemProperty -Path $openWith -Name $progId -ErrorAction SilentlyContinue) } 30 ("." + $format.Ext + " Open With entry survived uninstall")
    Wait-Until { -not (Test-Path ("HKCU:\Software\Classes\" + $progId)) } 30 ($progId + " survived uninstall")
  }
  Assert-Profile
}

# -------------------------------------------------------------------- UIA

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;

public static class QuartetWin32 {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
}
'@

function Test-Visible {
  param($Element, [bool]$RequireHit = $false)
  if ($Element.Current.IsOffscreen) { return $false }
  $handle = $Element.Current.NativeWindowHandle
  if ($handle -eq 0) { return $true }
  if (-not [QuartetWin32]::IsWindowVisible([IntPtr]$handle)) { return $false }
  $rect = [QuartetWin32+RECT]::new()
  if (-not [QuartetWin32]::GetWindowRect([IntPtr]$handle, [ref]$rect)) { return $false }
  if ($rect.Right -le $rect.Left -or $rect.Bottom -le $rect.Top) { return $false }
  if (-not $RequireHit) { return $true }
  $point = [QuartetWin32+POINT]::new()
  $point.X = [int](($rect.Left + $rect.Right) / 2)
  $point.Y = [int](($rect.Top + $rect.Bottom) / 2)
  return ([QuartetWin32]::WindowFromPoint($point) -eq [IntPtr]$handle)
}

function Get-SetupWindow {
  param([int]$ProcessId)
  $condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $ProcessId)
  return [System.Windows.Automation.AutomationElement]::RootElement.FindFirst(
    [System.Windows.Automation.TreeScope]::Children, $condition)
}

function Wait-SetupWindow {
  param($Process, [int]$Seconds)
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    if ($Process.HasExited) { throw ("Setup exited early with " + $Process.ExitCode) }
    $window = Get-SetupWindow $Process.Id
    if ($null -ne $window) { return $window }
    Start-Sleep -Milliseconds 500
  }
  throw "The setup window did not appear."
}

function Find-UiElement {
  param($Window, [string]$ControlType, [string]$NameLike, [string]$ClassNameLike = "*", [bool]$ExcludeCheckBox = $false)
  if ($null -eq $Window) { return $null }
  if ($ControlType -eq "Any") {
    $condition = [System.Windows.Automation.Condition]::TrueCondition
  } else {
    $control = switch ($ControlType) {
      "Button" { [System.Windows.Automation.ControlType]::Button }
      "Text" { [System.Windows.Automation.ControlType]::Text }
      "CheckBox" { [System.Windows.Automation.ControlType]::CheckBox }
      default { throw ("Unsupported control type: " + $ControlType) }
    }
    $condition = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      $control)
  }
  $elements = $Window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
  foreach ($element in $elements) {
    # NSIS controls map to Pane or Button depending on the theme, and hidden
    # pages stay in the tree, so match any type and require a visible handle.
    # The legacy checkbox text contains "installs", so button lookups must skip
    # checkboxes or "*Install*" toggles the cleanup box instead of advancing.
    if ($ExcludeCheckBox -and $element.Current.ControlType -eq [System.Windows.Automation.ControlType]::CheckBox) { continue }
    if ($element.Current.Name -like $NameLike -and
        $element.Current.ClassName -like $ClassNameLike -and
        (Test-Visible $element ($ClassNameLike -eq "Button"))) { return $element }
  }
  return $null
}

function Wait-Text {
  param($Window, [string]$NameLike, [int]$Seconds)
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    $element = Find-UiElement $Window "Any" $NameLike
    if ($null -ne $element) { return $element }
    Start-Sleep -Milliseconds 250
  }
  return $null
}

function Wait-Button {
  param($Window, [string[]]$Names, [int]$Seconds)
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    foreach ($label in $Names) {
      $button = Find-UiElement $Window "Any" $label "Button" $true
      if ($null -ne $button -and [QuartetWin32]::IsWindowEnabled([IntPtr]$button.Current.NativeWindowHandle)) {
        return $button
      }
    }
    Start-Sleep -Milliseconds 400
  }
  throw ("No " + ($Names -join "/") + " button appeared.")
}

function Invoke-UiElement {
  param($Element)
  $handle = $Element.Current.NativeWindowHandle
  if ($handle -ne 0) {
    [QuartetWin32]::PostMessage([IntPtr]$handle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
  } else {
    $pattern = $Element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $pattern.Invoke()
  }
}

function Get-CheckState {
  param($Element)
  $handle = $Element.Current.NativeWindowHandle
  if ($handle -ne 0) {
    return ([QuartetWin32]::SendMessage([IntPtr]$handle, 0x00F0, [IntPtr]::Zero, [IntPtr]::Zero)).ToInt64()
  }
  $toggle = $Element.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
  if ($toggle.Current.ToggleState -eq [System.Windows.Automation.ToggleState]::On) { return 1 }
  return 0
}

function Write-UiDiagnostics {
  param($Process)
  Write-Host ("[debug] setup exited=" + $Process.HasExited + " code=" + $(if ($Process.HasExited) { $Process.ExitCode } else { "running" }))
  $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
    [System.Windows.Automation.TreeScope]::Children,
    [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($window in $windows) {
    if ($window.Current.ProcessId -ne $Process.Id) { continue }
    Write-Host ("[debug] window '" + $window.Current.Name + "' class=" + $window.Current.ClassName)
    $elements = $window.FindAll(
      [System.Windows.Automation.TreeScope]::Descendants,
      [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($element in $elements) {
      if ([string]::IsNullOrWhiteSpace($element.Current.Name)) { continue }
      Write-Host ("[debug] " + $element.Current.ControlType.ProgrammaticName + " '" + $element.Current.Name + "'")
    }
  }
}

function Install-Interactive {
  Write-Host "[interactive] starting the setup"
  $process = Start-Process -FilePath $setup -ArgumentList ("/D=" + $installDir) -PassThru
  $window = Wait-SetupWindow $process 120

  $checkbox = $null
  for ($step = 0; $step -lt 6; $step++) {
    # The checkbox is the marker for the active legacy page; hidden pages keep
    # their controls in the tree, so a hit test is what distinguishes them.
    $checkbox = Find-UiElement $window "Any" "Remove the old Quartet program installs (your documents stay)" "Button"
    if ($null -ne $checkbox) { break }
    $next = Find-UiElement $window "Any" "Next >" "Button" $true
    if ($null -ne $next) {
      Invoke-UiElement $next
      $deadline = (Get-Date).AddSeconds(5)
      while ((Get-Date) -lt $deadline) {
        $checkbox = Find-UiElement $window "Any" "Remove the old Quartet program installs (your documents stay)" "Button"
        if ($null -ne $checkbox) { break }
        Start-Sleep -Milliseconds 250
      }
      if ($null -ne $checkbox) { break }
    } else {
      Start-Sleep -Milliseconds 500
    }
  }
  Assert-True ($null -ne $checkbox) "The interactive setup never showed the legacy cleanup page."
  Write-Host "[interactive] legacy page found"

  Assert-True ((Get-CheckState $checkbox) -eq 1) "The legacy cleanup checkbox is not checked by default."
  Write-Host "[interactive] cleanup checkbox is checked"

  # MUI labels the last page before InstFiles "Install", and our custom page
  # sits after the directory page, so accept either label here.
  $action = Wait-Button $window @("Install", "Next >") 30
  Write-Host ("[interactive] advancing with '" + $action.Current.Name + "'")
  Invoke-UiElement $action
  Start-Sleep -Milliseconds 700

  if ($action.Current.Name -like "*Next*") {
    $action = Wait-Button $window @("Install", "Finish") 120
  }
  if ($action.Current.Name -like "*Install*") {
    Invoke-UiElement $action
    Write-Host "[interactive] install started; waiting for Finish"
    $finish = $null
    $clicks = 0
    $deadline = (Get-Date).AddSeconds(180)
    while ((Get-Date) -lt $deadline) {
      if ($process.HasExited) { throw ("The setup exited before Finish with " + $process.ExitCode) }
      $current = Get-SetupWindow $process.Id
      if ($null -eq $current) { Start-Sleep -Milliseconds 500; continue }
      $finish = Find-UiElement $current "Any" "Finish" "Button" $true
      if ($null -ne $finish) { break }
      $retry = Find-UiElement $current "Any" "Install" "Button" $true
      if ($null -ne $retry -and $clicks -lt 5) {
        Write-Host ("[interactive] Install still present, enabled=" + $retry.Current.IsEnabled + "; attempt " + ($clicks + 1))
        if ($retry.Current.IsEnabled) {
          Invoke-UiElement $retry
          $clicks++
        }
      }
      Start-Sleep -Milliseconds 2000
    }
    if ($null -eq $finish) {
      Write-UiDiagnostics $process
      foreach ($app in $legacyApps) {
        $log = Join-Path (Join-Path $fixtureRoot $app.Key) "invoked.txt"
        Write-Host ("[debug] " + $app.Label + " stub log: " + $(if (Test-Path $log) { (Get-Content $log -Raw).Trim() } else { "missing" }))
      }
      throw "The interactive setup never reached Finish."
    }
  } else {
    $finish = $action
  }
  $run = Find-UiElement $window "Any" "Run Quartet Office" "Button"
  if ($null -ne $run) {
    if ((Get-CheckState $run) -eq 1) { Invoke-UiElement $run }
  }
  Invoke-UiElement $finish
  if (-not $process.WaitForExit(120000)) { throw "The interactive setup did not exit." }
  Assert-True ($process.ExitCode -eq 0) ("The interactive setup exited with " + $process.ExitCode)
  Start-Sleep -Milliseconds 500
  Stop-Quartet
}

function Install-Silent {
  Write-Host "[silent] starting the setup"
  $process = Start-Process -FilePath $setup -ArgumentList ("/S /D=" + $installDir) -Wait -PassThru
  Assert-True ($process.ExitCode -eq 0) ("The silent setup exited with " + $process.ExitCode)
}

function Uninstall {
  $uninstaller = Join-Path $installDir ("Uninstall " + $name + ".exe")
  Assert-True (Test-Path $uninstaller) ("Missing uninstaller: " + $uninstaller)
  $process = Start-Process -FilePath $uninstaller -ArgumentList "/S" -Wait -PassThru
  if ($process.ExitCode -ne 0) { Write-Host ("[warn] uninstaller exited with " + $process.ExitCode) }
  Assert-Uninstalled
}

# --------------------------------------------------------------- scenario 1

Reset-Fixture
$env:QUARTET_FIXTURE_PROFILE = $fixtureProfile
Write-Host "[fixture] five 2.4.1 keys and one 3.0.0 decoy are installed"
Install-Interactive
Assert-LegacyRan $false
Assert-Associations (Join-Path $installDir $exeName)
Assert-True (Test-Path $startShortcut) "The interactive install did not create the Start Menu shortcut."
Assert-Profile
Uninstall
Write-Host "[interactive] passed"

# --------------------------------------------------------------- scenario 2

Reset-Fixture
Install-Silent
Assert-LegacyRan $false
Assert-Associations (Join-Path $installDir $exeName)
Assert-Profile
Uninstall
Write-Host "[silent] passed"

# ------------------------------------------------------------------ cleanup

Remove-PathIfPresent ($uninstallRoot + "\" + $decoy.Key)
Remove-PathIfPresent $fixtureRoot
Remove-PathIfPresent $installRoot
Remove-PathIfPresent $profileDir
Remove-PathIfPresent $startMenu
Remove-PathIfPresent $desktopShortcut
Remove-Item Env:\QUARTET_FIXTURE_PROFILE -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "Verified the 2.4.1 to 3.0 upgrade: interactive page, silent /S, five stubs, v3 decoy, three Open With entries, and the profile sentinel."

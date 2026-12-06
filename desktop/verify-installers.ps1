# Verifies the five per-user NSIS installers on a clean Windows runner:
# install every setup silently, launch each app from its Start Menu shortcut,
# uninstall it silently, and confirm that %APPDATA%\Quartet Office survives.
#
# CI-only on purpose: it writes to the real Start Menu and profile, so it
# refuses to run unless CI=true. `.github/workflows/installers.yml` calls it
# after `npm run installer`; the card is marked complete only after this exits 0.

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

if ($env:CI -ne "true") {
  throw "This script installs into the real Start Menu and profile. Run it on a disposable Windows runner with CI=true."
}

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$manifest = Get-Content (Join-Path $root "package.json") -Raw | ConvertFrom-Json
$version = $manifest.version

$apps = [ordered]@{
  office = @{ Label = "Office"; Extension = $null; ProgId = $null }
  docs   = @{ Label = "Docs";   Extension = "docx"; ProgId = "Quartet.Docs.Document" }
  sheets = @{ Label = "Sheets"; Extension = "xlsx"; ProgId = "Quartet.Sheets.Workbook" }
  slides = @{ Label = "Slides"; Extension = "pptx"; ProgId = "Quartet.Slides.Presentation" }
  photos = @{ Label = "Photos"; Extension = $null; ProgId = $null }
}

$base = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$installRoot = Join-Path $base "quartet-installer-check"
$profileDir = Join-Path $env:APPDATA "Quartet Office"
$sentinel = Join-Path $profileDir "ci-sentinel.txt"
$startMenu = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Quartet Office"
$desktop = [Environment]::GetFolderPath("Desktop")
$shell = New-Object -ComObject WScript.Shell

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

# A clean runner has no Quartet process, profile or Start Menu group. Refusing
# instead of deleting them keeps a mistaken local run from touching real data.
$running = @(Get-Process -Name "Quartet*" -ErrorAction SilentlyContinue)
Assert-True ($running.Count -eq 0) ("Close Quartet before running: " + (($running | ForEach-Object { $_.ProcessName }) -join ", "))
Assert-True (-not (Test-Path $profileDir)) ("Refusing to run: " + $profileDir + " already exists. Use a clean Windows profile.")
Assert-True (-not (Test-Path $startMenu)) ("Refusing to run: " + $startMenu + " already exists. Use a clean Windows profile.")

# The association keys and desktop shortcuts are part of the install surface
# too, so a reused profile cannot satisfy the install checks without the
# installer doing anything. Refuse rather than deleting anything.
foreach ($key in $apps.Keys) {
  $app = $apps[$key]
  $name = "Quartet " + $app.Label
  Assert-True (-not (Test-Path (Join-Path $desktop ($name + ".lnk")))) ("Refusing to run: the " + $name + " desktop shortcut already exists. Use a clean Windows profile.")
  if ($app.Extension) {
    $progId = $app.ProgId
    $openWith = "HKCU:\Software\Classes\." + $app.Extension + "\OpenWithProgids"
    Assert-True (-not (Test-Path ("HKCU:\Software\Classes\" + $progId))) ("Refusing to run: the " + $progId + " ProgID already exists. Use a clean Windows profile.")
    Assert-True ($null -eq (Get-ItemProperty -Path $openWith -Name $progId -ErrorAction SilentlyContinue)) ("Refusing to run: the " + $progId + " Open With entry already exists. Use a clean Windows profile.")
  }
}

if (Test-Path $installRoot) { Remove-Item -Path $installRoot -Recurse -Force }
New-Item -ItemType Directory -Path $installRoot | Out-Null

# 1. Install all five, and verify the files, uninstaller, Start Menu shortcut
#    and (where applicable) Open With registration each setup makes.
foreach ($key in $apps.Keys) {
  $app = $apps[$key]
  $name = "Quartet " + $app.Label
  $setup = Join-Path $root ("dist\installers\" + $key + "\" + $name + " Setup " + $version + ".exe")
  Assert-True (Test-Path $setup) ("Missing installer: " + $setup)

  $dir = Join-Path $installRoot $key
  Assert-True ($dir -notmatch "\s") ("NSIS /D path must not contain spaces: " + $dir)

  Write-Host ("[install] " + $name)
  $setupProcess = Start-Process -FilePath $setup -ArgumentList ("/S /D=" + $dir) -Wait -PassThru
  Assert-True ($setupProcess.ExitCode -eq 0) ($name + " setup exited with " + $setupProcess.ExitCode)

  $exe = Join-Path $dir ($name + ".exe")
  $uninstaller = Join-Path $dir ("Uninstall " + $name + ".exe")
  $shortcut = Join-Path $startMenu ($name + ".lnk")
  Wait-Until { Test-Path $exe } 60 ($name + " executable was not installed")
  Wait-Until { Test-Path $uninstaller } 60 ($name + " uninstaller was not installed")
  Wait-Until { Test-Path $shortcut } 30 ($name + " Start Menu shortcut was not created")
  $desktopShortcut = Join-Path $desktop ($name + ".lnk")
  Wait-Until { Test-Path $desktopShortcut } 30 ($name + " desktop shortcut was not created")
  $desktopTarget = $shell.CreateShortcut($desktopShortcut).TargetPath
  Assert-True ($desktopTarget -ieq $exe) ($name + " desktop shortcut points at '" + $desktopTarget + "' instead of '" + $exe + "'")

  if ($app.Extension) {
    $ext = $app.Extension
    $progId = $app.ProgId
    $openWith = "HKCU:\Software\Classes\." + $ext + "\OpenWithProgids"
    Wait-Until {
      $null -ne (Get-ItemProperty -Path $openWith -Name $progId -ErrorAction SilentlyContinue)
    } 30 ($name + " did not register its Open With entry")
    Assert-True (Test-Path ("HKCU:\Software\Classes\" + $progId)) ($name + " ProgID is missing")
  }
}

# The profile is shared by all five builds. The sentinel is written once and
# checked after every uninstall, so a deleteAppDataOnUninstall regression fails.
New-Item -ItemType Directory -Path $profileDir | Out-Null
Set-Content -Path $sentinel -Value "keep-me" -NoNewline -Encoding ascii

# 2. Launch each app through its Start Menu shortcut. The shortcut is the only
#    launch path used, so this proves the installed link and target work.
foreach ($key in $apps.Keys) {
  $app = $apps[$key]
  $name = "Quartet " + $app.Label
  $shortcut = Join-Path $startMenu ($name + ".lnk")

  $expected = Join-Path (Join-Path $installRoot $key) ($name + ".exe")
  $target = $shell.CreateShortcut($shortcut).TargetPath
  Write-Host ("[launch] " + $name + " from " + $shortcut)
  Write-Host ("[launch] target " + $target)
  Assert-True (-not [string]::IsNullOrWhiteSpace($target)) ($name + " shortcut has no target")
  Assert-True (Test-Path $target) ($name + " shortcut target does not exist: " + $target)
  Assert-True ($target -ieq $expected) ($name + " shortcut points at '" + $target + "' instead of '" + $expected + "'")

  Start-Process -FilePath $shortcut | Out-Null

  # An Electron app is several processes with the same name (main, GPU,
  # renderers, utility). Any of them may be first in Get-Process, and only the
  # main one owns the window, so every candidate is checked, not just the first.
  $proc = $null
  $sawProcess = $false
  $deadline = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
    $candidates = @(Get-Process -Name $name -ErrorAction SilentlyContinue)
    if ($candidates.Count -eq 0) { continue }
    if (-not $sawProcess) {
      Write-Host ("[wait] " + $name + " process is running; waiting for its window")
      $sawProcess = $true
    }
    foreach ($candidate in $candidates) {
      $candidate.Refresh()
      if ($candidate.MainWindowHandle -ne 0 -and -not [string]::IsNullOrWhiteSpace($candidate.MainWindowTitle)) {
        $proc = $candidate
        break
      }
    }
    if ($null -ne $proc) { break }
  }
  if ($null -eq $proc) {
    Write-Host ("[debug] no window for " + $name + "; Quartet processes:")
    Get-Process -Name "Quartet*" -ErrorAction SilentlyContinue | ForEach-Object {
      $_.Refresh()
      Write-Host ("[debug] " + $_.ProcessName + " pid=" + $_.Id + " handle=" + $_.MainWindowHandle + " title='" + $_.MainWindowTitle + "' responding=" + $_.Responding)
    }
    Write-Host ("[debug] shortcut target: " + $target)
    Get-ChildItem $profileDir -Force -ErrorAction SilentlyContinue | Select-Object Name,Length,LastWriteTime | Format-Table -AutoSize | Out-String | Write-Host
  }
  Assert-True ($null -ne $proc) ($name + " did not open a window from its Start Menu shortcut")

  # The window must belong to the exe the shortcut targets, not another
  # same-named binary that happened to be on the machine.
  $ownerPath = $null
  try { $ownerPath = $proc.Path } catch { $ownerPath = $null }
  Assert-True ($ownerPath -and ($ownerPath -ieq $target)) ($name + " opened a window owned by '" + $ownerPath + "' instead of '" + $target + "'")

  $title = $proc.MainWindowTitle
  Assert-True ($title -eq $name) ($name + " opened a window titled '" + $title + "'")
  Assert-True ($proc.Responding) ($name + " window is not responding")
  Write-Host ("[launched] " + $name + " title='" + $title + "'")

  $null = $proc.CloseMainWindow()
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline -and -not $proc.HasExited) {
    Start-Sleep -Milliseconds 250
  }
  if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
  Wait-Until {
    $null -eq (Get-Process -Name $name -ErrorAction SilentlyContinue)
  } 30 ($name + " did not exit after its window closed")

  # Let the single-instance mutex release before the next shortcut starts.
  Start-Sleep -Seconds 3
}

# 3. Uninstall each app and verify the reverse of the install, then the profile.
$remaining = @($apps.Keys)
foreach ($key in $apps.Keys) {
  $app = $apps[$key]
  $name = "Quartet " + $app.Label
  $dir = Join-Path $installRoot $key
  $uninstaller = Join-Path $dir ("Uninstall " + $name + ".exe")
  $shortcut = Join-Path $startMenu ($name + ".lnk")
  $desktopShortcut = Join-Path $desktop ($name + ".lnk")

  Write-Host ("[uninstall] " + $name)
  Assert-True (Test-Path $uninstaller) ("Missing uninstaller: " + $uninstaller)
  $uninstallProcess = Start-Process -FilePath $uninstaller -ArgumentList "/S" -Wait -PassThru
  if ($uninstallProcess.ExitCode -ne 0) {
    Write-Host ("[warn] " + $name + " uninstaller exited with " + $uninstallProcess.ExitCode + "; checking its effects")
  }

  Wait-Until {
    -not (Test-Path (Join-Path $dir ($name + ".exe")))
  } 60 ($name + " executable survived uninstall")
  Wait-Until { -not (Test-Path $shortcut) } 30 ($name + " Start Menu shortcut survived uninstall")
  Wait-Until { -not (Test-Path $desktopShortcut) } 30 ($name + " desktop shortcut survived uninstall")
  Wait-Until { -not (Test-Path $dir) } 60 ($name + " install directory survived uninstall")

  # Uninstalling one app must not remove the shared "Quartet Office" group or
  # a still-installed app's shortcut.
  $remaining = @($remaining | Where-Object { $_ -ne $key })
  foreach ($otherKey in $remaining) {
    $otherName = "Quartet " + $apps[$otherKey].Label
    Assert-True (Test-Path (Join-Path $startMenu ($otherName + ".lnk"))) ($name + " uninstall removed " + $otherName + "'s Start Menu shortcut")
    Assert-True (Test-Path (Join-Path $desktop ($otherName + ".lnk"))) ($name + " uninstall removed " + $otherName + "'s desktop shortcut")
  }

  if ($app.Extension) {
    $ext = $app.Extension
    $progId = $app.ProgId
    $openWith = "HKCU:\Software\Classes\." + $ext + "\OpenWithProgids"
    Wait-Until {
      $null -eq (Get-ItemProperty -Path $openWith -Name $progId -ErrorAction SilentlyContinue)
    } 30 ($name + " Open With entry survived uninstall")
    Wait-Until {
      -not (Test-Path ("HKCU:\Software\Classes\" + $progId))
    } 30 ($name + " ProgID survived uninstall")
  }

  Assert-True (Test-Path $sentinel) ("Uninstall removed " + $profileDir)
  $text = (Get-Content $sentinel -Raw).Trim()
  Assert-True ($text -eq "keep-me") ("Uninstall changed " + $sentinel)
}

Assert-True (-not (Test-Path $startMenu)) ("Uninstall left the Start Menu group " + $startMenu)

$leftover = @(Get-Process -Name "Quartet*" -ErrorAction SilentlyContinue)
Assert-True ($leftover.Count -eq 0) ("Quartet left running: " + (($leftover | ForEach-Object { $_.ProcessName }) -join ", "))

Remove-Item -Path $installRoot -Recurse -Force -ErrorAction SilentlyContinue
Write-Host ""
Write-Host ("Verified all five installers: install, Start Menu launch, uninstall, and " + $profileDir + " survived.")

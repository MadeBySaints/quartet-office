# Verifies the single per-user NSIS installer on a clean Windows runner:
# install it silently, launch Quartet Office from its Start Menu shortcut,
# uninstall it, and confirm that %APPDATA%\Quartet Office survives.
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
$name = "Quartet Office"
$exeName = $name + ".exe"

# One executable, three formats. Each ProgID must exist after install and be
# gone after uninstall, and every command must point at that one exe.
$formats = @(
  @{ Ext = "docx"; ProgId = "Quartet.Docs.Document" },
  @{ Ext = "xlsx"; ProgId = "Quartet.Sheets.Workbook" },
  @{ Ext = "pptx"; ProgId = "Quartet.Slides.Presentation" }
)

$base = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$installRoot = Join-Path $base "quartet-installer-check"
$installDir = Join-Path $installRoot "office"
$profileDir = Join-Path $env:APPDATA "Quartet Office"
$sentinel = Join-Path $profileDir "ci-sentinel.txt"
$startMenu = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Quartet Office"
$startShortcut = Join-Path $startMenu ($name + ".lnk")
$desktop = [Environment]::GetFolderPath("Desktop")
$desktopShortcut = Join-Path $desktop ($name + ".lnk")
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
Assert-True (-not (Test-Path $desktopShortcut)) ("Refusing to run: the " + $name + " desktop shortcut already exists. Use a clean Windows profile.")

# The association keys are part of the install surface too, so a reused profile
# cannot satisfy the install checks without the installer doing anything.
foreach ($format in $formats) {
  $progId = $format.ProgId
  $openWith = "HKCU:\Software\Classes\." + $format.Ext + "\OpenWithProgids"
  Assert-True (-not (Test-Path ("HKCU:\Software\Classes\" + $progId))) ("Refusing to run: the " + $progId + " ProgID already exists. Use a clean Windows profile.")
  Assert-True ($null -eq (Get-ItemProperty -Path $openWith -Name $progId -ErrorAction SilentlyContinue)) ("Refusing to run: the " + $progId + " Open With entry already exists. Use a clean Windows profile.")
}

if (Test-Path $installRoot) { Remove-Item -Path $installRoot -Recurse -Force }
New-Item -ItemType Directory -Path $installRoot | Out-Null

$setup = Join-Path $root ("dist\installers\office\" + $name + " Setup " + $version + ".exe")
Assert-True (Test-Path $setup) ("Missing installer: " + $setup)
Assert-True ($installDir -notmatch "\s") ("NSIS /D path must not contain spaces: " + $installDir)

# 1. Install silently to a scratch directory and verify the files, Start Menu
#    and desktop shortcuts, Open With registrations and the association command.
Write-Host ("[install] " + $name)
$setupProcess = Start-Process -FilePath $setup -ArgumentList ("/S /D=" + $installDir) -Wait -PassThru
Assert-True ($setupProcess.ExitCode -eq 0) ($name + " setup exited with " + $setupProcess.ExitCode)

$exe = Join-Path $installDir $exeName
$uninstaller = Join-Path $installDir ("Uninstall " + $name + ".exe")
Wait-Until { Test-Path $exe } 60 ($name + " executable was not installed")
Wait-Until { Test-Path $uninstaller } 60 ($name + " uninstaller was not installed")
Wait-Until { Test-Path $startShortcut } 30 ($name + " Start Menu shortcut was not created")
Wait-Until { Test-Path $desktopShortcut } 30 ($name + " desktop shortcut was not created")

$desktopTarget = $shell.CreateShortcut($desktopShortcut).TargetPath
Assert-True ($desktopTarget -ieq $exe) ($name + " desktop shortcut points at '" + $desktopTarget + "' instead of '" + $exe + "'")
$startTarget = $shell.CreateShortcut($startShortcut).TargetPath
Assert-True ($startTarget -ieq $exe) ($name + " Start Menu shortcut points at '" + $startTarget + "' instead of '" + $exe + "'")

foreach ($format in $formats) {
  $ext = $format.Ext
  $progId = $format.ProgId
  $openWith = "HKCU:\Software\Classes\." + $ext + "\OpenWithProgids"
  Wait-Until {
    $null -ne (Get-ItemProperty -Path $openWith -Name $progId -ErrorAction SilentlyContinue)
  } 30 ($name + " did not register its Open With entry for ." + $ext)
  Assert-True (Test-Path ("HKCU:\Software\Classes\" + $progId)) ($name + " ProgID is missing for ." + $ext)

  # Open With must launch this installed exe, and pass it the chosen file.
  $command = (Get-ItemProperty -Path ("HKCU:\Software\Classes\" + $progId + "\shell\open\command") -ErrorAction SilentlyContinue)."(default)"
  Write-Host ("[assoc] ." + $ext + " -> " + $command)
  Assert-True ($command -and ($command -like ('"' + $exe + '" "%1"'))) ("." + $ext + " opens with '" + $command + "' instead of the installed exe")
  Assert-True ($null -ne (Get-ItemProperty -Path ("HKCU:\Software\Classes\" + $progId + "\Application") -Name "ApplicationName" -ErrorAction SilentlyContinue)) ("." + $ext + " ProgID has no ApplicationName")
}

# 2. The profile is written by the running app, so create the sentinel now and
#    require it to survive the uninstall.
New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
Set-Content -Path $sentinel -Value "keep-me" -NoNewline -Encoding ascii

# 3. Launch through the Start Menu shortcut: the only launch path used, so this
#    proves the installed link and target work together.
Write-Host ("[launch] " + $name + " from " + $startShortcut)
$target = $shell.CreateShortcut($startShortcut).TargetPath
Write-Host ("[launch] target " + $target)
Assert-True (-not [string]::IsNullOrWhiteSpace($target)) ($name + " shortcut has no target")
Assert-True (Test-Path $target) ($name + " shortcut target does not exist: " + $target)
Assert-True ($target -ieq $exe) ($name + " shortcut points at '" + $target + "' instead of '" + $exe + "'")

Start-Process -FilePath $startShortcut | Out-Null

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

# 4. Uninstall and verify the reverse of the install, then the profile.
Write-Host ("[uninstall] " + $name)
Assert-True (Test-Path $uninstaller) ("Missing uninstaller: " + $uninstaller)
$uninstallProcess = Start-Process -FilePath $uninstaller -ArgumentList "/S" -Wait -PassThru
if ($uninstallProcess.ExitCode -ne 0) {
  Write-Host ("[warn] " + $name + " uninstaller exited with " + $uninstallProcess.ExitCode + "; checking its effects")
}

Wait-Until { -not (Test-Path (Join-Path $installDir $exeName)) } 60 ($name + " executable survived uninstall")
Wait-Until { -not (Test-Path $startShortcut) } 30 ($name + " Start Menu shortcut survived uninstall")
Wait-Until { -not (Test-Path $desktopShortcut) } 30 ($name + " desktop shortcut survived uninstall")
Wait-Until { -not (Test-Path $installDir) } 60 ($name + " install directory survived uninstall")

foreach ($format in $formats) {
  $ext = $format.Ext
  $progId = $format.ProgId
  $openWith = "HKCU:\Software\Classes\." + $ext + "\OpenWithProgids"
  Wait-Until {
    $null -eq (Get-ItemProperty -Path $openWith -Name $progId -ErrorAction SilentlyContinue)
  } 30 ("." + $ext + " Open With entry survived uninstall")
  Wait-Until {
    -not (Test-Path ("HKCU:\Software\Classes\" + $progId))
  } 30 ("." + $ext + " ProgID survived uninstall")
}

Assert-True (Test-Path $sentinel) ("Uninstall removed " + $profileDir)
$text = (Get-Content $sentinel -Raw).Trim()
Assert-True ($text -eq "keep-me") ("Uninstall changed " + $sentinel)
Assert-True (-not (Test-Path $startMenu)) ("Uninstall left the Start Menu group " + $startMenu)

$leftover = @(Get-Process -Name "Quartet*" -ErrorAction SilentlyContinue)
Assert-True ($leftover.Count -eq 0) ("Quartet left running: " + (($leftover | ForEach-Object { $_.ProcessName }) -join ", "))

Remove-Item -Path $installRoot -Recurse -Force -ErrorAction SilentlyContinue
Write-Host ""
Write-Host ("Verified the " + $name + " installer: install, Start Menu launch, three Open With entries, uninstall, and " + $profileDir + " survived.")

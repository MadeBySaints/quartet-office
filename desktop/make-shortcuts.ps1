# Installs the packaged Quartet Office app and creates one desktop shortcut.
# Build it first:  npm run package
#
# The executable is copied to %LOCALAPPDATA%\Programs\Quartet Office, so the
# shortcut keeps working if the project folder is moved or deleted.

$ErrorActionPreference = "Stop"

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $here
$installDir = Join-Path $env:LOCALAPPDATA "Programs\Quartet Office"

$source = Join-Path $root "dist\office\Quartet Office.exe"
if (-not (Test-Path $source)) {
  Write-Host "Not built yet. Run 'npm run package' first."
  exit 1
}

New-Item -ItemType Directory -Force -Path $installDir | Out-Null
$target = Join-Path $installDir "Quartet Office.exe"
try {
  Copy-Item -Path $source -Destination $target -Force
} catch {
  # A running copy holds its own exe open; the existing shortcut keeps working.
  if (-not (Test-Path $target)) {
    Write-Host ("Could not install Quartet Office: " + $_.Exception.Message)
    exit 1
  }
  Write-Host ("Kept the previous Quartet Office build. Close Quartet Office and run 'npm run shortcuts' again to update it.")
}

$iconSource = Join-Path $root "assets\icons\office.ico"
$iconTarget = Join-Path $installDir "office.ico"
if (Test-Path $iconSource) {
  Copy-Item -Path $iconSource -Destination $iconTarget -Force
  $iconLocation = $iconTarget + ",0"
} else {
  $iconLocation = $target + ",0"
}

$desktop = [Environment]::GetFolderPath("Desktop")
$lnk = Join-Path $desktop "Quartet Office.lnk"
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($lnk)
$shortcut.TargetPath = $target
$shortcut.WorkingDirectory = $installDir
$shortcut.IconLocation = $iconLocation
$shortcut.Description = "Quartet Office"
$shortcut.Save()
Write-Host ("Created " + $lnk + "  ->  " + $target)

# The five per-app builds are retired. Remove their shortcuts and installed
# copies so an upgrade does not leave five dead entries beside the one app.
$retired = @("Quartet Docs", "Quartet Sheets", "Quartet Slides", "Quartet Photos",
  "Quartet ZapChat", "Quartet Teams")
foreach ($label in $retired) {
  $oldShortcut = Join-Path $desktop ($label + ".lnk")
  if (Test-Path $oldShortcut) { Remove-Item -Path $oldShortcut -Force }
}
$stale = @("Quartet Docs.exe", "Quartet Sheets.exe", "Quartet Slides.exe", "Quartet Photos.exe",
  "docs.ico", "sheets.ico", "slides.ico", "photos.ico",
  "Quartet ZapChat.exe", "zapchat.ico", "Quartet Teams.exe", "teams.ico")
foreach ($name in $stale) {
  $stalePath = Join-Path $installDir $name
  if (Test-Path $stalePath) { Remove-Item -Path $stalePath -Force -ErrorAction SilentlyContinue }
}
Write-Host "Removed any retired per-app builds and shortcuts."

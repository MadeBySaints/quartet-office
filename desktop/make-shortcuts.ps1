# Installs the packaged Quartet apps and creates one desktop shortcut each.
# Build them first:  npm run package
#
# The executables are copied to %LOCALAPPDATA%\Programs\Quartet Office, so the
# shortcuts keep working if the project folder is moved or deleted.

$ErrorActionPreference = "Stop"

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $here
$installDir = Join-Path $env:LOCALAPPDATA "Programs\Quartet Office"

$apps = [ordered]@{
  "Office" = "office"
  "Docs"   = "docs"
  "Sheets" = "sheets"
  "Slides" = "slides"
  "Photos" = "photos"
}

$desktop = [Environment]::GetFolderPath("Desktop")
$missing = @()

foreach ($label in $apps.Keys) {
  $source = Join-Path $root ("dist\" + $apps[$label] + "\Quartet " + $label + ".exe")

  if (-not (Test-Path $source)) {
    $missing += $label
    continue
  }

  New-Item -ItemType Directory -Force -Path $installDir | Out-Null
  $target = Join-Path $installDir ("Quartet " + $label + ".exe")
  try {
    Copy-Item -Path $source -Destination $target -Force
  } catch {
    # A running copy holds its own exe open; the other apps still update and
    # the existing shortcut keeps working. Rerun once it is closed.
    if (-not (Test-Path $target)) {
      Write-Host ("Could not install Quartet " + $label + ": " + $_.Exception.Message)
      $missing += $label
      continue
    }
    Write-Host ("Kept the previous Quartet " + $label + " build. Close Quartet " + $label +
      " and run 'npm run shortcuts' again to update it.")
  }

  # Each app has its own icon; the shortcut points at the .ico file so the
  # desktop and taskbar never fall back to the generic Electron mark.
  $iconSource = Join-Path $root ("assets\icons\" + $apps[$label] + ".ico")
  $iconTarget = Join-Path $installDir ($apps[$label] + ".ico")
  if (Test-Path $iconSource) {
    Copy-Item -Path $iconSource -Destination $iconTarget -Force
    $iconLocation = $iconTarget + ",0"
  } else {
    $iconLocation = $target + ",0"
  }

  $lnk = Join-Path $desktop ("Quartet " + $label + ".lnk")
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($lnk)
  $shortcut.TargetPath = $target
  $shortcut.WorkingDirectory = $installDir
  $shortcut.IconLocation = $iconLocation
  $shortcut.Description = "Quartet " + $label
  $shortcut.Save()
  Write-Host ("Created " + $lnk + "  ->  " + $target)
}

# ZapChat and Teams are retired. Remove their installed executable, icon and
# desktop shortcut so no dead entry is left behind.
foreach ($retired in @("Quartet ZapChat", "Quartet Teams")) {
  $oldShortcut = Join-Path $desktop ($retired + ".lnk")
  if (Test-Path $oldShortcut) { Remove-Item -Path $oldShortcut -Force }
}
foreach ($stale in @("Quartet ZapChat.exe", "zapchat.ico", "Quartet Teams.exe", "teams.ico")) {
  $stalePath = Join-Path $installDir $stale
  if (Test-Path $stalePath) { Remove-Item -Path $stalePath -Force -ErrorAction SilentlyContinue }
}
Write-Host "Removed any retired ZapChat/Teams build and shortcut."

if ($missing.Count -gt 0) {
  Write-Host ("Not built yet: " + ($missing -join ", ") + ". Run 'npm run package' first.")
  exit 1
}

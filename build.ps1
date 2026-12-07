# Builds Quartet Office from this checkout on Windows, without code signing.
#
# Double-click build.cmd rather than this file. The .cmd wrapper bypasses the
# PowerShell execution policy for this one process and keeps the console open
# if anything fails.

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root
$script:Npm = $null

# The exact runtime downloaded only when the machine has no usable Node.
# Keep this in step with BUILDING.md; the hash is checked before extraction.
$NodeVersion = "22.23.5"
$NodeSha256 = "4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3"
$BuildRoot = Join-Path $Root ".build"
$NodeRoot = Join-Path $BuildRoot "node"
$NodeZip = Join-Path $BuildRoot "node-$NodeVersion-win-x64.zip"

function Say([string]$Text){
  Write-Host ""
  Write-Host "== $Text ==" -ForegroundColor Cyan
}

function Stop-Build([string]$Message){
  throw $Message
}

function Find-Npm([string]$NodeDirectory){
  $cmd = Join-Path $NodeDirectory "npm.cmd"
  if(Test-Path $cmd){ return $cmd }
  return $null
}

function Use-SystemNode {
  $node = Get-Command "node.exe" -ErrorAction SilentlyContinue
  if(-not $node){ return $false }
  try {
    $version = (& $node.Source -p "process.versions.node" 2>$null)
    if(-not $version){ return $false }
    $major = [int](($version -split "\.")[0])
    if($major -lt 20){
      Write-Host "Found Node $version, which is too old for this build."
      return $false
    }
    $nodeDir = Split-Path -Parent $node.Source
    $npm = Find-Npm $nodeDir
    if(-not $npm){ return $false }
    $script:Npm = $npm
    $env:Path = "$nodeDir;$env:Path"
    Write-Host "Using Node $version from $nodeDir"
    return $true
  } catch {
    return $false
  }
}

function Install-PrivateNode {
  Say "Installing a private Node.js $NodeVersion runtime"
  Write-Host "No usable Node.js was found. This downloads the official Windows x64"
  Write-Host "Node.js ZIP from nodejs.org into .build and verifies its SHA-256."
  Write-Host "It does not install anything system-wide and does not need administrator rights."

  New-Item -ItemType Directory -Force -Path $BuildRoot | Out-Null

  if(-not (Test-Path $NodeZip)){
    $url = "https://nodejs.org/dist/v$NodeVersion/node-v$NodeVersion-win-x64.zip"
    Write-Host "Downloading $url"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $NodeZip
  }

  Write-Host "Verifying the Node.js download..."
  $actual = (Get-FileHash -Path $NodeZip -Algorithm SHA256).Hash.ToLowerInvariant()
  if($actual -ne $NodeSha256){
    Remove-Item $NodeZip -Force -ErrorAction SilentlyContinue
    Stop-Build "The Node.js download did not match the expected SHA-256. Delete .build and try again."
  }

  if(Test-Path $NodeRoot){
    Remove-Item $NodeRoot -Recurse -Force
  }
  New-Item -ItemType Directory -Force -Path $NodeRoot | Out-Null
  Expand-Archive -Path $NodeZip -DestinationPath $NodeRoot -Force

  $nodeExe = Get-ChildItem -Path $NodeRoot -Filter "node.exe" -Recurse -File | Select-Object -First 1
  if(-not $nodeExe){
    Stop-Build "The downloaded Node.js archive did not contain node.exe."
  }

  $nodeDir = Split-Path -Parent $nodeExe.FullName
  $npm = Find-Npm $nodeDir
  if(-not $npm){
    Stop-Build "The downloaded Node.js archive did not contain npm.cmd."
  }

  $script:Npm = $npm
  $env:Path = "$nodeDir;$env:Path"
  Write-Host "Using private Node $(& $nodeExe.FullName -v) at $nodeDir"
}

function Invoke-Npm([string]$Label, [string[]]$Arguments){
  Say $Label
  & $script:Npm @Arguments
  if($LASTEXITCODE -ne 0){
    Stop-Build "$Label failed with exit code $LASTEXITCODE."
  }
}

try {
  if($env:OS -ne "Windows_NT"){
    Stop-Build "This builder is for Windows only."
  }

  Write-Host "Quartet Office - local source build"
  Write-Host "Project: $Root"
  Write-Host "Nothing will be signed, published or installed system-wide."

  # Packaged Electron refuses many NODE_OPTIONS values; do not let the caller's
  # shell settings break electron-builder's child processes.
  if($env:NODE_OPTIONS){
    Write-Host "Ignoring NODE_OPTIONS for this build."
    Remove-Item Env:NODE_OPTIONS -ErrorAction SilentlyContinue
  }

  if(-not (Use-SystemNode)){
    Install-PrivateNode
  }

  Invoke-Npm "Installing locked dependencies" @("ci", "--no-audit", "--no-fund")
  Invoke-Npm "Running the test suite" @("test")
  Invoke-Npm "Building the portable app" @("run", "package")
  Invoke-Npm "Building the installer" @("run", "installer")

  $portable = Join-Path $Root "dist\office\Quartet Office.exe"
  $installerDir = Join-Path $Root "dist\installers\office"
  $installer = Get-ChildItem -Path $installerDir -Filter "Quartet Office Setup *.exe" -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1

  if(-not (Test-Path $portable)){
    Stop-Build "The portable executable was not created at $portable."
  }
  if(-not $installer){
    Stop-Build "The installer executable was not created in $installerDir."
  }

  Say "Build complete"
  Write-Host "Portable:  $portable"
  Write-Host "Installer: $($installer.FullName)"
  Write-Host ""
  Write-Host "SHA-256:"
  Get-FileHash -Path $portable -Algorithm SHA256 | ForEach-Object { Write-Host "  $($_.Hash)  $($_.Path)" }
  Get-FileHash -Path $installer.FullName -Algorithm SHA256 | ForEach-Object { Write-Host "  $($_.Hash)  $($_.Path)" }
  Write-Host ""
  Write-Host "These files were built on this machine and have no downloaded-file"
  Write-Host "mark. They are still unsigned; antivirus or Smart App Control may warn."
  Write-Host "Your documents live in %APPDATA%\Quartet Office, independent of this folder."

  $open = Read-Host "Open the build folder now? [Y/n]"
  if($open -notmatch "^[Nn]") {
    Start-Process explorer.exe -ArgumentList "/select,`"$portable`""
  }
} catch {
  Write-Host ""
  Write-Host "Build failed: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "See BUILDING.md for prerequisites and troubleshooting." -ForegroundColor Yellow
  exit 1
}

param(
  [string[]]$Map = @('de_mirage'),
  [string]$Cs2Dir,
  [string]$Source2Viewer,
  [string]$Distribution,
  [string]$AssetsDir,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) {
  throw 'WSL is required. Install an Ubuntu distribution via wsl --install -d Ubuntu, then reopen PowerShell.'
}
if (-not $Cs2Dir -and $env:CS2_DIR) { $Cs2Dir = $env:CS2_DIR }
if (-not $Cs2Dir) {
  $entry = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Steam App 730' -ErrorAction SilentlyContinue
  $Cs2Dir = $entry.InstallLocation
  if (-not $Cs2Dir) {
    $Cs2Dir = Join-Path ${env:ProgramFiles(x86)} 'Steam\steamapps\common\Counter-Strike Global Offensive'
  }
}
if (-not (Test-Path -LiteralPath (Join-Path $Cs2Dir 'game\csgo\gameinfo.gi'))) {
  throw "CS2 was not found at $Cs2Dir. Pass -Cs2Dir with the Steam installation directory."
}
foreach ($name in $Map) {
  if ($name -cnotmatch '^(all|[a-z0-9_]+)$') { throw "Invalid map name $name" }
}

if (-not $Distribution -and $env:CS2VIEWER_WSL_DISTRO) { $Distribution = $env:CS2VIEWER_WSL_DISTRO }
$wsl_args = @()
if ($Distribution) { $wsl_args = @('-d', $Distribution) }
function Get-LinuxPath([string]$WindowsPath) {
  $native_path = (Resolve-Path -LiteralPath $WindowsPath).ProviderPath
  $linux_path = & wsl.exe @wsl_args --exec wslpath -u "$native_path"
  if ($LASTEXITCODE -ne 0 -or -not $linux_path) { throw "Could not translate $WindowsPath to a WSL path." }
  return [string]$linux_path
}

& wsl.exe @wsl_args --exec /bin/true | Out-Null
if ($LASTEXITCODE -ne 0) {
  throw '3D export needs an installed WSL Linux distribution. Use wsl --install -d Ubuntu, then retry from the replay.'
}
$project = Get-LinuxPath (Join-Path $PSScriptRoot '..')
$cs2 = Get-LinuxPath $Cs2Dir
$cli = $Source2Viewer
if ($cli -and (Test-Path -LiteralPath $cli)) { $cli = Get-LinuxPath $cli }
if (-not $cli) { $cli = '-' }
if ($AssetsDir) {
  New-Item -ItemType Directory -Force -Path $AssetsDir | Out-Null
  $output = Get-LinuxPath $AssetsDir
} else {
  $output = "$project/assets"
}
$args_for_build = @($Map)
if ($Force) { $args_for_build += '--force' }

& wsl.exe @wsl_args --exec env "ASSETS_DIR=$output" bash "$project/tools/build-companion-assets.sh" "$cs2" "$cli" @args_for_build
if ($LASTEXITCODE -ne 0) { throw "Asset export exited with code $LASTEXITCODE. Check the terminal and assets\build.log." }

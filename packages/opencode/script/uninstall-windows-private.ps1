<#
.SYNOPSIS
  Removes every OpenCode install for the current Windows user: OpenCode Private MSIs (v1 and v2),
  the public OpenCode installers, and copies installed through npm, bun, scoop, chocolatey or the
  install script, together with their PATH entries.

.PARAMETER Quiet
  Run the MSI and other uninstallers without UI.

.PARAMETER KeepConfig
  Leave opencode.json and the config directory in place. Otherwise they are copied to a
  timestamped backup folder in the user profile before they are removed.

.PARAMETER KeepData
  Leave sessions, logs and caches in place.

.PARAMETER DryRun
  Only list what would be removed.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\uninstall-windows-private.ps1 -DryRun
#>
param(
  [switch]$Quiet,
  [switch]$KeepConfig,
  [switch]$KeepData,
  [switch]$DryRun
)

# Written for Windows PowerShell 5.1 as well as PowerShell 7: no ternaries, no ?? and no &&.
$ErrorActionPreference = "Stop"
$failures = New-Object System.Collections.Generic.List[string]
$profileRoot = $env:USERPROFILE

function Invoke-Step([string]$description, [scriptblock]$action) {
  if ($DryRun) {
    Write-Host "[dry-run] $description"
    return
  }
  Write-Host $description
  try {
    & $action
  } catch {
    $failures.Add("$description -> $($_.Exception.Message)")
    Write-Warning "$description failed: $($_.Exception.Message)"
  }
}

function Remove-PathIfExists([string]$path, [string]$label) {
  if (!(Test-Path -LiteralPath $path)) { return }
  Invoke-Step "Removing $label`: $path" { Remove-Item -LiteralPath $path -Recurse -Force }
}

function Test-Admin {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  return (New-Object Security.Principal.WindowsPrincipal $identity).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Invoke-Native([string]$file, [string[]]$arguments) {
  # Start-Process refuses an empty ArgumentList, so it is passed only when there is one.
  $options = @{ FilePath = $file; Wait = $true; PassThru = $true }
  if ($arguments -and $arguments.Count -gt 0) { $options.ArgumentList = $arguments }
  $process = Start-Process @options
  # 3010: success, restart required. 1605: product already gone.
  if (@(0, 3010, 1605) -notcontains $process.ExitCode) {
    throw "$file exited with code $($process.ExitCode)"
  }
}

# 1. Running copies hold files open, so stop them first. The MSI runs OpenCode through its own
#    bun.exe, which is stopped only when it runs from an OpenCode directory.
$running = @(Get-Process -Name "opencode", "opencode-private" -ErrorAction SilentlyContinue)
$running += @(Get-Process -Name "bun" -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path -match "\\(OpenCode Private|\.opencode)\\" })
foreach ($process in ($running | Sort-Object Id -Unique)) {
  $id = $process.Id
  Invoke-Step "Stopping $($process.ProcessName) (pid $id)" { Stop-Process -Id $id -Force }
}

# 2. MSIs, read from Windows Installer itself: a per-user MSI is not listed under the HKCU
#    Uninstall key, so the registry alone misses OpenCode Private. Every product is matched by
#    name, and OpenCode Private also by its UpgradeCode in case a build was renamed.
$upgradeCode = "{1F8C375D-6316-4A20-967C-3FA2B098EAA1}"
$installer = New-Object -ComObject WindowsInstaller.Installer
function Get-ComProperty($target, [string]$name, [object[]]$arguments) {
  return $target.GetType().InvokeMember($name, [Reflection.BindingFlags]::GetProperty, $null, $target, $arguments)
}
function Get-MsiProperty([string]$name, [object[]]$arguments) {
  try { return Get-ComProperty $installer $name $arguments } catch { return $null }
}
# Windows Installer lists are COM StringLists, read by index. The list is fetched with InvokeMember
# directly: returning it from a function would let PowerShell unroll it into bare strings.
function Get-MsiList([string]$name, [object[]]$arguments) {
  try {
    $list = $installer.GetType().InvokeMember($name, [Reflection.BindingFlags]::GetProperty, $null, $installer, $arguments)
  } catch {
    return @()
  }
  $items = @()
  $count = Get-ComProperty $list "Count" @()
  for ($i = 0; $i -lt $count; $i++) { $items += "$(Get-ComProperty $list 'Item' @($i))" }
  return $items
}
$related = @(Get-MsiList "RelatedProducts" @($upgradeCode))
$msis = @(@(Get-MsiList "Products" @()) | Where-Object {
    $related -contains $_ -or "$(Get-MsiProperty 'ProductInfo' @($_, 'ProductName'))" -match "^opencode(\s|-|$)"
  })
$handled = @{}
foreach ($productCode in $msis) {
  $handled[$productCode.ToUpperInvariant()] = $true
  $name = "$(Get-MsiProperty 'ProductInfo' @($productCode, 'ProductName')) $(Get-MsiProperty 'ProductInfo' @($productCode, 'VersionString'))".Trim()
  # AssignmentType 1 is a per-machine install, which only an administrator can remove.
  if ("$(Get-MsiProperty 'ProductInfo' @($productCode, 'AssignmentType'))" -eq "1" -and !(Test-Admin)) {
    $failures.Add("$name is installed for all users; run this script as administrator to remove it.")
    Write-Warning "$name is installed for all users; run this script as administrator to remove it."
    continue
  }
  $msiArguments = @("/x", $productCode, "/norestart")
  if ($Quiet) { $msiArguments += "/qn" } else { $msiArguments += "/passive" }
  Invoke-Step "Uninstalling $name (MSI $productCode)" { Invoke-Native "msiexec.exe" $msiArguments }
}

# 3. Other installers registered under Apps & features (NSIS, Inno), skipping the MSIs above.
$uninstallRoots = @(
  "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
  "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
  "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"
)
$installs = @(Get-ItemProperty -Path $uninstallRoots -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -match "^opencode(\s|-|$)" -and !$handled.ContainsKey($_.PSChildName.ToUpperInvariant()) })
if ($msis.Count -eq 0 -and $installs.Count -eq 0) { Write-Host "No OpenCode entry found under Apps & features." }

foreach ($install in $installs) {
  $name = "$($install.DisplayName) $($install.DisplayVersion)".Trim()
  if ($install.PSPath -like "*HKEY_LOCAL_MACHINE*" -and !(Test-Admin)) {
    $failures.Add("$name is installed for all users; run this script as administrator to remove it.")
    Write-Warning "$name is installed for all users; run this script as administrator to remove it."
    continue
  }

  # An MSI that Windows Installer no longer knows: msiexec answers 1605, which counts as removed.
  if ("$($install.UninstallString)" -match "msiexec.*(\{[0-9A-Fa-f-]{36}\})") {
    $productCode = $Matches[1]
    $msiArguments = @("/x", $productCode, "/norestart")
    if ($Quiet) { $msiArguments += "/qn" } else { $msiArguments += "/passive" }
    Invoke-Step "Uninstalling $name (MSI $productCode)" { Invoke-Native "msiexec.exe" $msiArguments }
    continue
  }

  # Non-MSI installers (NSIS, Inno) register their own uninstaller; /S is the silent switch for NSIS.
  $command = "$($install.QuietUninstallString)"
  if (!$command) { $command = "$($install.UninstallString)" }
  if (!$command) {
    $failures.Add("$name has no uninstall command; remove it from Settings > Apps.")
    continue
  }
  $file = $command
  $rest = ""
  if ($command -match '^\s*"([^"]+)"\s*(.*)$') {
    $file = $Matches[1]
    $rest = $Matches[2]
  } elseif ($command -match '^\s*(\S+)\s*(.*)$') {
    $file = $Matches[1]
    $rest = $Matches[2]
  }
  $exeArguments = @()
  if ($rest) { $exeArguments += $rest }
  if (!$install.QuietUninstallString -and $Quiet) { $exeArguments += "/S" }
  Invoke-Step "Uninstalling $name ($file)" { Invoke-Native $file $exeArguments }
}

# 4. Copies installed through package managers.
$npmPackage = Join-Path $env:APPDATA "npm\node_modules\opencode-ai"
if (Test-Path -LiteralPath $npmPackage) {
  if (Get-Command npm -ErrorAction SilentlyContinue) {
    Invoke-Step "Uninstalling the npm global package opencode-ai" { & npm uninstall -g opencode-ai | Out-Host }
  }
  # Removed directly as well, in case npm is gone or left the shims behind.
  Remove-PathIfExists $npmPackage "npm package"
  foreach ($shim in @("opencode", "opencode.cmd", "opencode.ps1")) {
    Remove-PathIfExists (Join-Path $env:APPDATA "npm\$shim") "npm shim"
  }
}

$bunPackage = Join-Path $profileRoot ".bun\install\global\node_modules\opencode-ai"
if (Test-Path -LiteralPath $bunPackage) {
  if (Get-Command bun -ErrorAction SilentlyContinue) {
    Invoke-Step "Uninstalling the bun global package opencode-ai" { & bun remove -g opencode-ai | Out-Host }
  }
  Remove-PathIfExists $bunPackage "bun package"
  foreach ($shim in @("opencode.exe", "opencode.bunx", "opencode.cmd")) {
    Remove-PathIfExists (Join-Path $profileRoot ".bun\bin\$shim") "bun shim"
  }
}

$scoopRoot = $env:SCOOP
if (!$scoopRoot) { $scoopRoot = Join-Path $profileRoot "scoop" }
if ((Test-Path -LiteralPath (Join-Path $scoopRoot "apps\opencode")) -and (Get-Command scoop -ErrorAction SilentlyContinue)) {
  Invoke-Step "Uninstalling the scoop package opencode" { & scoop uninstall opencode | Out-Host }
}

if ($env:ChocolateyInstall -and (Test-Path -LiteralPath (Join-Path $env:ChocolateyInstall "lib\opencode"))) {
  if (Test-Admin) {
    Invoke-Step "Uninstalling the chocolatey package opencode" { & choco uninstall opencode -y | Out-Host }
  } else {
    $failures.Add("OpenCode is installed with chocolatey; run this script as administrator to remove it.")
  }
}

# 5. Directories the installers leave behind: the MSI's install folder and the install script's.
Remove-PathIfExists (Join-Path $env:LOCALAPPDATA "OpenCode Private") "OpenCode Private install directory"
Remove-PathIfExists (Join-Path $profileRoot ".opencode") "install script directory"
if (Test-Path "HKCU:\Software\GreenHatx\OpenCodePrivate") {
  Invoke-Step "Removing registry key HKCU\Software\GreenHatx\OpenCodePrivate" {
    Remove-Item "HKCU:\Software\GreenHatx\OpenCodePrivate" -Recurse -Force
  }
}

# 6. PATH entries that pointed at the removed directories.
$userPath = [Environment]::GetEnvironmentVariable("PATH", "User")
if ($userPath) {
  $trim = [char[]]@("\", "/")
  $stale = @(
    (Join-Path $env:LOCALAPPDATA "OpenCode Private\bin"),
    (Join-Path $profileRoot ".opencode\bin")
  ) | ForEach-Object { $_.TrimEnd($trim).ToLowerInvariant() }
  $parts = @($userPath -split ";" | Where-Object { $_ })
  $kept = @($parts | Where-Object { $stale -notcontains $_.TrimEnd($trim).ToLowerInvariant() })
  if ($kept.Count -ne $parts.Count) {
    Invoke-Step "Removing OpenCode directories from the user PATH" {
      [Environment]::SetEnvironmentVariable("PATH", ($kept -join ";"), "User")
    }
  }
}

# 7. Config. OPENCODE_CONFIG may have been set by hand for an older install.
if ([Environment]::GetEnvironmentVariable("OPENCODE_CONFIG", "User")) {
  Invoke-Step "Removing the user environment variable OPENCODE_CONFIG" {
    [Environment]::SetEnvironmentVariable("OPENCODE_CONFIG", $null, "User")
  }
}

if (!$KeepConfig) {
  $configs = @(
    (Join-Path $profileRoot ".config\opencode.json"),
    (Join-Path $profileRoot ".config\opencode.jsonc"),
    (Join-Path $profileRoot ".config\opencode")
  ) | Where-Object { Test-Path -LiteralPath $_ }
  if (@($configs).Count -gt 0) {
    # The config holds the gateway URL and API key, so it is kept aside rather than lost.
    $backup = Join-Path $profileRoot ("opencode-config-backup-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
    Invoke-Step "Backing up config to $backup" {
      New-Item -ItemType Directory -Force -Path $backup | Out-Null
      foreach ($config in $configs) { Copy-Item -LiteralPath $config -Destination $backup -Recurse -Force }
    }
    # Removed only once the backup exists, so a failed backup never costs the user their config.
    if ($DryRun -or (Test-Path -LiteralPath $backup)) {
      foreach ($config in $configs) { Remove-PathIfExists $config "config" }
    }
  }
}

if (!$KeepData) {
  # OpenCode keeps XDG-style directories under the profile on Windows as well.
  Remove-PathIfExists (Join-Path $profileRoot ".local\share\opencode") "data directory"
  Remove-PathIfExists (Join-Path $profileRoot ".local\state\opencode") "state directory"
  Remove-PathIfExists (Join-Path $profileRoot ".cache\opencode") "cache directory"
  Remove-PathIfExists (Join-Path $env:APPDATA "opencode") "app data"
  Remove-PathIfExists (Join-Path $env:LOCALAPPDATA "opencode") "local app data"
  Remove-PathIfExists (Join-Path $env:LOCALAPPDATA "opencode-private") "private local app data"
}

# 8. Report anything still reachable. PATH is re-read so this terminal's stale copy is ignored.
if (!$DryRun) {
  $env:PATH = [Environment]::GetEnvironmentVariable("PATH", "Machine") + ";" +
    [Environment]::GetEnvironmentVariable("PATH", "User")
  $left = @(Get-Command "opencode", "opencode-private" -All -ErrorAction SilentlyContinue | ForEach-Object { $_.Source })
  foreach ($path in $left) { $failures.Add("Still on PATH: $path") }
}

Write-Host ""
if ($failures.Count -gt 0) {
  Write-Warning "Finished with $($failures.Count) item(s) to check:"
  foreach ($failure in $failures) { Write-Host " - $failure" }
  exit 1
}
if ($DryRun) {
  Write-Host "Dry run complete. Run again without -DryRun to remove the items above."
  exit 0
}
Write-Host "OpenCode removed. Open a new terminal so the PATH change takes effect."
exit 0

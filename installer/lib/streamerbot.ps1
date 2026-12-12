# Streamer.bot integration for the Stream Tools installer.
# JSON edits are done by SbJson.cs (compiled here against Streamer.bot's own
# Newtonsoft.Json, so its files round-trip byte for byte). Streamer.bot must be closed.

$script:SbJsonSource = Join-Path $PSScriptRoot 'SbJson.cs'

function Import-SbJsonHelper([string]$sbDir) {
  $nj = Join-Path $sbDir 'Newtonsoft.Json.dll'
  [void][Reflection.Assembly]::LoadFrom($nj)
  if (-not ('StreamToolsSbJson' -as [type])) {
    Add-Type -TypeDefinition ([IO.File]::ReadAllText($script:SbJsonSource)) -ReferencedAssemblies @($nj, 'System.Core', 'System.Xml', 'System.Runtime.Serialization') -Language CSharp
  }
}

# ------------------------------------------------------------------ discovery

function Test-StreamerBotDir([string]$dir) {
  return [bool]($dir -and (Test-Path (Join-Path $dir 'Streamer.bot.exe')) -and (Test-Path (Join-Path $dir 'data')))
}

# Candidate Streamer.bot folders, best guess first.
function Find-StreamerBotDirs([string]$remembered, [switch]$Quick) {
  $found = New-Object System.Collections.Generic.List[string]
  function Add-Dir([string]$d) {
    if (-not $d) { return }
    $d = $d.TrimEnd('\')
    if ((Test-StreamerBotDir $d) -and -not $found.Contains($d)) { $found.Add($d) }
  }

  Add-Dir $remembered
  foreach ($p in @(Get-Process -Name 'Streamer.bot' -ErrorAction SilentlyContinue)) { try { Add-Dir (Split-Path $p.Path) } catch { } }

  $shell = New-Object -ComObject WScript.Shell
  $lnkDirs = @("$env:USERPROFILE\Desktop", "$env:PUBLIC\Desktop", "$env:USERPROFILE\OneDrive\Desktop",
    "$env:APPDATA\Microsoft\Windows\Start Menu", "$env:ProgramData\Microsoft\Windows\Start Menu",
    "$env:APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar")
  foreach ($d in $lnkDirs) {
    if (-not (Test-Path $d)) { continue }
    Get-ChildItem $d -Filter *.lnk -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
      try { $t = $shell.CreateShortcut($_.FullName).TargetPath; if ($t -match '(?i)streamer\.bot\.exe$') { Add-Dir (Split-Path $t) } } catch { }
    }
  }

  if (-not $Quick -or $found.Count -eq 0) {
    $roots = @("$env:USERPROFILE\Desktop", "$env:USERPROFILE\Documents", "$env:USERPROFILE\Downloads", "$env:USERPROFILE",
      "$env:USERPROFILE\OneDrive", $env:ProgramFiles, ${env:ProgramFiles(x86)})
    $roots += @(Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue | Where-Object { $_.Used -ne $null } | ForEach-Object { $_.Root })
    foreach ($r in $roots | Select-Object -Unique) {
      if (-not $r -or -not (Test-Path $r)) { continue }
      Get-ChildItem $r -Filter 'Streamer.bot.exe' -Recurse -Depth 3 -ErrorAction SilentlyContinue | ForEach-Object { Add-Dir $_.DirectoryName }
    }
  }
  $byRecent = @($found | Sort-Object { $f = Join-Path $_ 'data\actions.json'; if (Test-Path $f) { (Get-Item $f).LastWriteTime } else { [datetime]::MinValue } } -Descending)
  if ($remembered -and $found.Contains($remembered.TrimEnd('\'))) {
    $byRecent = @($remembered.TrimEnd('\')) + @($byRecent | Where-Object { $_ -ne $remembered.TrimEnd('\') })
  }
  return , $byRecent
}

function Get-StreamerBotVersion([string]$dir) {
  try { return (Get-Item (Join-Path $dir 'Streamer.bot.exe')).VersionInfo.ProductVersion } catch { return '?' }
}

function Get-StreamerBotProcess([string]$dir) {
  return @(Get-Process -Name 'Streamer.bot' -ErrorAction SilentlyContinue | Where-Object {
      try { (-not $dir) -or ((Split-Path $_.Path) -eq $dir.TrimEnd('\')) } catch { $true } })
}

# ------------------------------------------------------------ websocket server

function Get-LocalIPv4 {
  $ips = @('127.0.0.1')
  try { $ips += @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop | ForEach-Object { $_.IPAddress }) }
  catch { $ips += @([Net.Dns]::GetHostAddresses([Net.Dns]::GetHostName()) | Where-Object { $_.AddressFamily -eq 'InterNetwork' } | ForEach-Object { $_.ToString() }) }
  return $ips
}

function Test-PortListening([int]$port) {
  try { return @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction Stop).Count -gt 0 } catch { return $false }
}

# Plan the Streamer.bot WebSocket server settings without breaking existing users of it:
#  - keep the address if it's a real address on this PC (other tools may rely on it)
#  - keep the port unless it collides with OBS's WebSocket port or another program
#  - switch the server on (auto start)
function Resolve-SbWebSocket([hashtable]$ws, [int]$obsPort) {
  $changes = @()
  $addr = [string]$ws.address
  $port = 0; [void][int]::TryParse([string]$ws.port, [ref]$port)
  $wildcard = @('0.0.0.0', '*', '+', 'localhost')
  if (-not $addr -or (($wildcard -notcontains $addr) -and ((Get-LocalIPv4) -notcontains $addr))) {
    $changes += "Streamer.bot WebSocket address '$addr' isn't an address on this PC: set to 127.0.0.1"
    $addr = '127.0.0.1'
  }
  # Streamer.bot is closed while we run, so anything listening on its port is another program.
  if ($port -le 0 -or $port -eq $obsPort -or (Test-PortListening $port)) {
    $old = $port
    $port = 8080
    while ($port -eq $obsPort -or (Test-PortListening $port)) { $port++ }
    $why = if ($old -eq $obsPort) { "it clashed with OBS's WebSocket port" } elseif ($old -le 0) { 'it was not set' } else { 'another program is using it' }
    $changes += "Streamer.bot WebSocket port $old changed to $port ($why)"
  }
  if ($ws.autoStart -ne 'true') { $changes += 'Streamer.bot WebSocket server turned on' }
  $clientHost = if ($wildcard -contains $addr) { '127.0.0.1' } else { $addr }
  $password = if ($ws.enableAuth -eq 'true') { [string]$ws.authPassword } else { '' }
  return @{ Address = $addr; Port = $port; Host = $clientHost; Password = $password; Changes = $changes }
}

# ------------------------------------------------------------------- install

function Get-EngineReferences {
  $fw = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
  return [string[]]@("$fw\mscorlib.dll", "$fw\System.dll", "$fw\System.Core.dll", '.\Newtonsoft.Json.dll', '.\Streamer.bot.Common.dll')
}

# Returns @{ Host; Port; Password; Changes; ActionId }
function Install-RewardsEngine([string]$sbDir, [string]$engineSource, [int]$obsPort, [string]$backupDir) {
  $data = Join-Path $sbDir 'data'
  $actionsPath = Join-Path $data 'actions.json'
  $settingsPath = Join-Path $data 'settings.json'
  if (-not (Test-Path $actionsPath) -or -not (Test-Path $settingsPath)) {
    throw "Streamer.bot at $sbDir has no saved settings yet. Open Streamer.bot once, close it, then run setup again."
  }
  Import-SbJsonHelper $sbDir
  New-Item -ItemType Directory -Force $backupDir | Out-Null
  foreach ($f in 'actions.json', 'settings.json') { Copy-Item (Join-Path $data $f) (Join-Path $backupDir $f) -Force }

  $changes = @()
  $result = [StreamToolsSbJson]::InstallAction($actionsPath, (Join-Path $data 'twitch_rewards.json'), [IO.File]::ReadAllText($engineSource), (Get-EngineReferences))
  $parts = $result.Split(';')
  $changes += $(if ($parts[0] -eq 'updated') { "Updated the 'Stream Rewards Engine' action" } else { "Added the 'Stream Rewards Engine' action" })
  $changes += "Linked $($parts[1].Split('=')[1]) channel point reward(s)"

  $current = @{}
  $d = [StreamToolsSbJson]::ReadSettings($settingsPath)
  foreach ($k in $d.Keys) { $current[$k] = $d[$k] }
  $plan = Resolve-SbWebSocket $current $obsPort
  $changes += $plan.Changes
  $needPresent = $current.presentViewersEnabled -ne 'true'
  if ($needPresent) { $changes += 'Turned on Present Viewers (needed for watch-time rewards)' }
  [StreamToolsSbJson]::ApplySettings($settingsPath, $plan.Address, $plan.Port, $needPresent)

  return @{ Host = $plan.Host; Port = $plan.Port; Password = $plan.Password; Changes = $changes; ActionId = [StreamToolsSbJson]::ActionId }
}

function Uninstall-RewardsEngine([string]$sbDir, [string]$backupDir) {
  $actionsPath = Join-Path $sbDir 'data\actions.json'
  if (-not (Test-Path $actionsPath)) { return $false }
  Import-SbJsonHelper $sbDir
  New-Item -ItemType Directory -Force $backupDir | Out-Null
  Copy-Item $actionsPath (Join-Path $backupDir 'actions.json') -Force
  return [StreamToolsSbJson]::UninstallAction($actionsPath)
}

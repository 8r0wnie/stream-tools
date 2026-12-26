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
function Install-RewardsEngine([string]$sbDir, [string]$engineSource, [int]$obsPort, [string]$backupDir, [bool]$forceEnable = $false) {
  $data = Join-Path $sbDir 'data'
  $actionsPath = Join-Path $data 'actions.json'
  $settingsPath = Join-Path $data 'settings.json'
  if (-not (Test-Path $actionsPath) -or -not (Test-Path $settingsPath)) {
    throw "Streamer.bot at $sbDir has no saved settings yet. Open Streamer.bot once, close it, then run setup again."
  }
  Import-SbJsonHelper $sbDir
  New-Item -ItemType Directory -Force $backupDir | Out-Null
  foreach ($f in 'actions.json', 'settings.json') { Copy-Item (Join-Path $data $f) (Join-Path $backupDir $f) -Force }

  # The engine keeps its data here; find out now if it won't be able to.
  $store = Join-Path $data 'stream-rewards'
  try {
    New-Item -ItemType Directory -Force $store | Out-Null
    $probe = Join-Path $store 'write-test.tmp'
    [IO.File]::WriteAllText($probe, 'ok')
    Remove-Item $probe -Force
  } catch { throw "BaldCoin can't save its data in $store`: $($_.Exception.Message)" }

  $changes = @()
  $result = [StreamToolsSbJson]::InstallAction($actionsPath, (Join-Path $data 'twitch_rewards.json'), [IO.File]::ReadAllText($engineSource), (Get-EngineReferences), $forceEnable)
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

# The Discord engine. Uses the same Streamer.bot WebSocket server as BaldCoin.
# Returns @{ Host; Port; Password; Changes; ActionId }
function Install-DiscordEngine([string]$sbDir, [string]$engineSource, [int]$obsPort, [string]$backupDir, [bool]$forceEnable = $false) {
  $data = Join-Path $sbDir 'data'
  $actionsPath = Join-Path $data 'actions.json'
  $settingsPath = Join-Path $data 'settings.json'
  if (-not (Test-Path $actionsPath) -or -not (Test-Path $settingsPath)) {
    throw "Streamer.bot at $sbDir has no saved settings yet. Open Streamer.bot once, close it, then run setup again."
  }
  Import-SbJsonHelper $sbDir
  New-Item -ItemType Directory -Force $backupDir | Out-Null
  foreach ($f in 'actions.json', 'settings.json') { Copy-Item (Join-Path $data $f) (Join-Path $backupDir $f) -Force }
  $store = Join-Path $data 'stream-discord'
  try { New-Item -ItemType Directory -Force $store | Out-Null }
  catch { throw "The Discord engine can't save its data in $store`: $($_.Exception.Message)" }

  $fw = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
  $refs = [string[]]((Get-EngineReferences) + @("$fw\System.Net.Http.dll", "$fw\System.Security.dll"))
  $result = [StreamToolsSbJson]::InstallDiscordAction($actionsPath, [IO.File]::ReadAllText($engineSource), $refs, $forceEnable)
  $changes = @($(if ($result -eq 'updated') { "Updated the 'Stream Tools Discord' action" } else { "Added the 'Stream Tools Discord' action" }))

  $current = @{}
  $d = [StreamToolsSbJson]::ReadSettings($settingsPath)
  foreach ($k in $d.Keys) { $current[$k] = $d[$k] }
  $plan = Resolve-SbWebSocket $current $obsPort
  $changes += $plan.Changes
  [StreamToolsSbJson]::ApplySettings($settingsPath, $plan.Address, $plan.Port, $false)
  return @{ Host = $plan.Host; Port = $plan.Port; Password = $plan.Password; Changes = $changes; ActionId = [StreamToolsSbJson]::DiscordActionId }
}

function Uninstall-DiscordEngine([string]$sbDir, [string]$backupDir) {
  $actionsPath = Join-Path $sbDir 'data\actions.json'
  if (-not (Test-Path $actionsPath)) { return $false }
  Import-SbJsonHelper $sbDir
  New-Item -ItemType Directory -Force $backupDir | Out-Null
  Copy-Item $actionsPath (Join-Path $backupDir 'actions.json') -Force
  # The bot token is a password: don't leave it behind. The join list and settings stay.
  $tokenFile = Join-Path $sbDir 'data\stream-discord\token.bin'
  if (Test-Path $tokenFile) { Remove-Item $tokenFile -Force; Write-Log '  Deleted the saved Discord bot token' }
  return [StreamToolsSbJson]::UninstallDiscordAction($actionsPath)
}

# Same encryption as the engine (DPAPI, this Windows user), so only Streamer.bot running as this user can read it.
$script:DiscordTokenEntropy = [Text.Encoding]::UTF8.GetBytes('StreamTools.Discord.v1')

function Save-DiscordToken([string]$sbDir, [string]$token) {
  Add-Type -AssemblyName System.Security
  $dir = Join-Path $sbDir 'data\stream-discord'
  New-Item -ItemType Directory -Force $dir | Out-Null
  $enc = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($token), $script:DiscordTokenEntropy, 'CurrentUser')
  [IO.File]::WriteAllBytes((Join-Path $dir 'token.bin'), $enc)
}

function Test-DiscordTokenSaved([string]$sbDir) {
  if (-not (Test-StreamerBotDir $sbDir)) { return $false }
  $f = Join-Path $sbDir 'data\stream-discord\token.bin'
  if (-not (Test-Path $f)) { return $false }
  try {
    Add-Type -AssemblyName System.Security
    [void][Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($f), $script:DiscordTokenEntropy, 'CurrentUser')
    return $true
  } catch { return $false }
}

# Remembers which server to use when the bot is in more than one (the engine's own settings file).
function Set-DiscordGuild([string]$sbDir, [string]$guildId) {
  if (-not $guildId) { return }
  $f = Join-Path $sbDir 'data\stream-discord\settings.json'
  $j = $null
  if (Test-Path $f) { try { $j = [IO.File]::ReadAllText($f) | ConvertFrom-Json } catch { $j = $null } }
  if (-not $j) { $j = [pscustomobject]@{ GuildId = ''; Tabs = @() } }
  if ($j.PSObject.Properties['GuildId']) { $j.GuildId = $guildId } else { $j | Add-Member -NotePropertyName GuildId -NotePropertyValue $guildId }
  [IO.File]::WriteAllText($f, ($j | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding $false))
}

function Uninstall-RewardsEngine([string]$sbDir, [string]$backupDir) {
  $actionsPath = Join-Path $sbDir 'data\actions.json'
  if (-not (Test-Path $actionsPath)) { return $false }
  Import-SbJsonHelper $sbDir
  New-Item -ItemType Directory -Force $backupDir | Out-Null
  Copy-Item $actionsPath (Join-Path $backupDir 'actions.json') -Force
  # The BaldCoin shop can have switched commands off; without the engine nobody would switch them back on.
  $commandsPath = Join-Path $sbDir 'data\commands.json'
  if (Test-Path $commandsPath) {
    Copy-Item $commandsPath (Join-Path $backupDir 'commands.json') -Force
    $n = [StreamToolsSbJson]::RestoreCommands($commandsPath, (Join-Path $sbDir 'data\stream-rewards\taken-commands.json'))
    if ($n) { Write-Log "  Switched $n Streamer.bot command(s) back on that the BaldCoin shop had replaced" }
  }
  return [StreamToolsSbJson]::UninstallAction($actionsPath)
}

# --------------------------------------------------------------- engine test

# Waits for a .NET task without freezing the wizard. $false if the deadline passes.
function Wait-SbTask($task, [datetime]$deadline) {
  while (-not $task.IsCompleted) {
    if ((Get-Date) -gt $deadline) { return $false }
    if ($script:Form) { [System.Windows.Forms.Application]::DoEvents() }
    Start-Sleep -Milliseconds 30
  }
  return $true
}

function Send-SbMessage($ws, [hashtable]$msg, [datetime]$deadline) {
  $bytes = [Text.Encoding]::UTF8.GetBytes(($msg | ConvertTo-Json -Compress -Depth 5))
  $t = $ws.SendAsync((New-Object 'ArraySegment[byte]' (, $bytes)), [Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None)
  if (-not (Wait-SbTask $t $deadline)) { throw 'Streamer.bot stopped responding' }
  $t.GetAwaiter().GetResult()
}

# Reads messages until one matches; $null if the deadline passes.
function Receive-SbMessage($ws, [scriptblock]$match, [datetime]$deadline) {
  $buf = New-Object byte[] 65536
  while ($true) {
    $ms = New-Object IO.MemoryStream
    do {
      $t = $ws.ReceiveAsync((New-Object 'ArraySegment[byte]' (, $buf)), [Threading.CancellationToken]::None)
      if (-not (Wait-SbTask $t $deadline)) { return $null }
      $r = $t.GetAwaiter().GetResult()
      if ($r.MessageType -eq [Net.WebSockets.WebSocketMessageType]::Close) { throw 'Streamer.bot closed the connection' }
      $ms.Write($buf, 0, $r.Count)
    } while (-not $r.EndOfMessage)
    try { $m = [Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json } catch { continue }
    if (& $match $m) { return $m }
  }
}

function Get-SbAuth([string]$password, $auth) {
  $sha = [Security.Cryptography.SHA256]::Create()
  $secret = [Convert]::ToBase64String($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($password + $auth.salt)))
  return [Convert]::ToBase64String($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($secret + $auth.challenge)))
}

# Engine errors Streamer.bot has logged since $since (compile errors, data folder problems...).
function Get-EngineLogErrors([string]$sbDir, [datetime]$since, [string]$actionName = 'Stream Rewards Engine', [string]$tag = 'StreamRewards') {
  $dir = Join-Path $sbDir 'logs'
  try {
    $custom = [string]([IO.File]::ReadAllText((Join-Path $sbDir 'data\settings.json')) | ConvertFrom-Json).logFolder
    if ($custom -and (Test-Path $custom)) { $dir = $custom }
  } catch { }
  $file = Get-ChildItem $dir -Filter 'log_*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
  if (-not $file) { return @() }
  # Streamer.bot still has the file open.
  $fs = New-Object IO.FileStream $file.FullName, ([IO.FileMode]::Open), ([IO.FileAccess]::Read), ([IO.FileShare]'ReadWrite, Delete')
  $reader = New-Object IO.StreamReader $fs
  try { $lines = $reader.ReadToEnd() -split "`r?`n" } finally { $reader.Dispose() }
  $found = @(); $compile = $false
  foreach ($l in $lines) {
    if ($l -notmatch '^\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\S* (\w+)\] (.*)$') { continue }
    $when = [datetime]::ParseExact($Matches[1], 'yyyy-MM-dd HH:mm:ss', [Globalization.CultureInfo]::InvariantCulture)
    $level = $Matches[2]; $text = $Matches[3]
    if ($when -lt $since.AddSeconds(-1)) { continue }
    if ($text -match "error creating the instance for '$([regex]::Escape($actionName))'") { $compile = $true; $found += "Streamer.bot couldn't compile the engine:"; continue }
    if ($compile -and $text -match 'error CS\d+') { $found += "  $text"; continue }
    $compile = $false
    # The Discord engine logs connection problems as warnings; BaldCoin's warnings are routine.
    if (($level -eq 'ERR' -or ($level -eq 'WRN' -and $tag -ne 'StreamRewards')) -and $text -match "\[$tag\]") { $found += $text }
  }
  return @($found | Select-Object -Unique -First 8)
}

function Test-RewardsEngine($sb, [string]$sbDir, [datetime]$since, [int]$startSeconds = 90, [int]$replySeconds = 60) {
  return Test-SbEngine $sb $sbDir $since $startSeconds $replySeconds 'rewards'
}

function Test-DiscordEngine($sb, [string]$sbDir, [datetime]$since, [int]$startSeconds = 90, [int]$replySeconds = 60) {
  return Test-SbEngine $sb $sbDir $since $startSeconds $replySeconds 'discord'
}

# Asks the running engine for its status, like the dock does.
# Returns @{ Ok; Message; Details; Status } where Message says what is wrong.
function Test-SbEngine($sb, [string]$sbDir, [datetime]$since, [int]$startSeconds, [int]$replySeconds, [string]$which) {
  $isDiscord = $which -eq 'discord'
  $label = if ($isDiscord) { 'The Discord engine' } else { 'The rewards engine' }
  $repairHint = if ($isDiscord) { 'click Install / Update again' } else { 'click Repair BaldCoin again' }
  $logArgs = if ($isDiscord) { @('Stream Tools Discord', 'StreamDiscord') } else { @('Stream Rewards Engine', 'StreamRewards') }
  $ws = $null
  try {
    $deadline = (Get-Date).AddSeconds($startSeconds)
    while ($true) {
      $ws = New-Object Net.WebSockets.ClientWebSocket
      $t = $ws.ConnectAsync([Uri]"ws://$($sb.Host):$($sb.Port)/", [Threading.CancellationToken]::None)
      if ((Wait-SbTask $t $deadline) -and $ws.State -eq 'Open') { break }
      $ws.Dispose()
      if ((Get-Date) -gt $deadline) {
        return @{ Ok = $false; Details = @(); Message = "Streamer.bot's WebSocket server didn't start on port $($sb.Port). Check that Streamer.bot opened and isn't showing a question, then $repairHint." }
      }
      [void](Wait-SbTask (New-Object 'Threading.Tasks.TaskCompletionSource[bool]').Task (Get-Date).AddMilliseconds(300))
    }
    $deadline = (Get-Date).AddSeconds(15)
    $hello = Receive-SbMessage $ws { param($m) $m.request -eq 'Hello' } $deadline
    if (-not $hello) { return @{ Ok = $false; Details = @(); Message = "Something answered on port $($sb.Port), but it isn't Streamer.bot." } }
    if ($hello.authentication) {
      Send-SbMessage $ws @{ request = 'Authenticate'; id = 'auth'; authentication = (Get-SbAuth $sb.Password $hello.authentication) } $deadline
      $r = Receive-SbMessage $ws { param($m) $m.id -eq 'auth' } $deadline
      if (-not $r -or $r.status -ne 'ok') { return @{ Ok = $false; Details = @(); Message = 'Streamer.bot rejected its WebSocket password.' } }
    }
    Send-SbMessage $ws @{ request = 'Subscribe'; id = 'sub'; events = @{ General = @('Custom') } } $deadline
    [void](Receive-SbMessage $ws { param($m) $m.id -eq 'sub' } $deadline)

    $deadline = (Get-Date).AddSeconds($replySeconds)
    Send-SbMessage $ws @{ request = 'DoAction'; id = 'do'; action = @{ id = $sb.ActionId }; args = @{ rsCommand = 'status'; rsRequestId = 'setup-test' } } $deadline
    $r = Receive-SbMessage $ws { param($m) ($m.id -eq 'do' -and $m.status -ne 'ok') -or $m.data.requestId -eq 'setup-test' } $deadline
    if ($r -and $r.data.type -eq 'status') {
      $d = $r.data.data
      $msg = if ($isDiscord) { "The Discord engine is working (v$($d.engineVersion))." } else { "The rewards engine is working (v$($d.engineVersion), $($d.viewers) viewers)." }
      return @{ Ok = $true; Details = @(); Message = $msg; Status = $d }
    }
    $why = if (-not $r) { "$label didn't answer within $replySeconds seconds." }
    elseif ($r.id -eq 'do') { "Streamer.bot couldn't run the engine: $($r.error)." }
    else { [string]$r.data.data }
    return @{ Ok = $false; Message = $why; Details = @(Get-EngineLogErrors $sbDir $since @logArgs) }
  } catch { return @{ Ok = $false; Message = "Couldn't test $($label.ToLower()): $($_.Exception.Message)"; Details = @(Get-EngineLogErrors $sbDir $since @logArgs) } }
  finally { if ($ws) { $ws.Dispose() } }
}

# After the Discord engine answers: wait (briefly) for it to finish logging in to Discord.
# Returns the latest status object.
function Wait-DiscordConnected($sb, [string]$sbDir, $status, [int]$seconds = 20) {
  $st = $status
  $deadline = (Get-Date).AddSeconds($seconds)
  while ($st -and (Get-Date) -lt $deadline -and
    (@('connecting', 'reconnecting', 'starting') -contains $st.state -or ($st.state -eq 'connected' -and -not $st.guild -and @($st.guilds).Count -eq 0))) {
    [void](Wait-SbTask (New-Object 'Threading.Tasks.TaskCompletionSource[bool]').Task (Get-Date).AddSeconds(2))
    $t = Test-SbEngine $sb $sbDir (Get-Date) 10 10 'discord'
    if ($t.Ok) { $st = $t.Status }
  }
  return $st
}

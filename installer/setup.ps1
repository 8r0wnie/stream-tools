<#
  Stream Tools - setup, update and uninstall wizard.
  Double-click "Install Stream Tools.bat" (or the "Stream Tools" Start menu shortcut).

  Installs:
    Chat Highlight  - click chat messages in an OBS dock to pop them up on stream
    BaldCoin        - viewer rewards engine in Streamer.bot + OBS dock + leaderboard overlay
    Discord         - Discord engine in Streamer.bot (your own bot) + OBS dock

  What it changes (everything backed up first, OBS/Streamer.bot closed while editing):
    %LOCALAPPDATA%\StreamTools\           the plugin files + settings + a copy of this setup
    OBS:          WebSocket server on (keeps your password), adds the docks
    Streamer.bot: adds the "Stream Rewards Engine" and "Stream Tools Discord" actions,
                  makes sure its WebSocket server is on and not clashing with OBS,
                  turns on Present Viewers. The Discord bot token is saved encrypted
                  (this Windows user only) in <Streamer.bot>\data\stream-discord.
  Updates come from the GitHub releases of the repo named in version.json.

  Command line (testing / automation):
    setup.ps1 -Silent [-Channel x] [-StreamerBotDir path] [-NoChatHighlight] [-NoRewards] [-NoDiscord] [-NoLaunch] [-Repair]
    setup.ps1 -Silent -Uninstall
    -ObsConfigDir / -InstallRoot override default locations; -SkipProcessCheck skips closing apps.
    -Preview <folder> draws the windows to PNG files there instead of showing them (for checking the layout).
#>
param(
  [string]$ObsConfigDir = (Join-Path $env:APPDATA 'obs-studio'),
  [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'StreamTools'),
  [string]$StreamerBotDir = '',
  [switch]$Silent,
  [switch]$Uninstall,
  [switch]$AutoInstall,
  [string]$Channel = $null,
  [string]$Position = $null,
  [int]$Duration = -1,
  [switch]$NoChatHighlight,
  [switch]$NoRewards,
  [switch]$NoDiscord,
  [switch]$NoLaunch,
  [switch]$Repair,
  [switch]$NoShortcuts,
  [switch]$SkipProcessCheck,
  [string]$Preview = '',
  [string]$OldChatHighlightDir = (Join-Path $env:LOCALAPPDATA 'ChatHighlight')
)

$ErrorActionPreference = 'Stop'
$PayloadDir = $PSScriptRoot
$AppSource = Join-Path $PayloadDir 'app'
$EngineSource = Join-Path $PayloadDir 'engine\RewardsEngine.cs'
$DiscordEngineSource = Join-Path $PayloadDir 'engine\DiscordEngine.cs'
$Utf8NoBom = New-Object System.Text.UTF8Encoding $false
$Package = [IO.File]::ReadAllText((Join-Path $PayloadDir 'version.json')) | ConvertFrom-Json
$script:LogBox = $null
$script:Form = $null
. (Join-Path $PayloadDir 'lib\streamerbot.ps1')
. (Join-Path $PayloadDir 'lib\discord-setup.ps1')
# A bot set up in this window, saved when Install runs: @{ Token; BotName; GuildId; GuildName }
$script:PendingDiscord = $null

$DockDefs = @{
  chat    = @{ Title = 'Chat Highlight'; Pattern = '(?i)chat-?highlight[^"]*/dock\.html'; File = 'chat-highlight\dock.html' }
  rewards = @{ Title = 'BaldCoin'; Pattern = '(?i)stream-rewards[^"]*/dock\.html'; File = 'stream-rewards\dock.html' }
  # Not just "Discord": a dock with the same title is replaced, and people may have their own Discord web dock.
  discord = @{ Title = 'Discord Manager'; Pattern = '(?i)/discord/dock\.html'; File = 'discord\dock.html' }
}

# ---------------------------------------------------------------- helpers ---

function Write-Log([string]$msg) {
  if ($script:LogBox) {
    $script:LogBox.AppendText($msg + [Environment]::NewLine)
    [System.Windows.Forms.Application]::DoEvents()
  } else { Write-Host $msg }
}

function Confirm-Action([string]$text, [string]$buttons = 'YesNo') {
  if ($Silent) { return $false }
  $r = [System.Windows.Forms.MessageBox]::Show($text, 'Stream Tools Setup', $buttons, 'Question')
  return ($r -eq 'Yes' -or $r -eq 'OK')
}

function Read-Text([string]$path) { [IO.File]::ReadAllText($path) }
function Write-Text([string]$path, [string]$text) { [IO.File]::WriteAllText($path, $text, $Utf8NoBom) }
function ConvertTo-JsString([string]$s) { ConvertTo-Json -InputObject ([string]$s) }

function Backup-Once([string]$path) {
  $bak = "$path.streamtools.bak"
  if ((Test-Path $path) -and -not (Test-Path $bak)) { Copy-Item $path $bak }
}

function New-Password {
  $chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'.ToCharArray()
  $bytes = New-Object byte[] 20
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}

function Set-Prop($obj, [string]$name, $value) {
  if ($obj.PSObject.Properties[$name]) { $obj.$name = $value }
  else { $obj | Add-Member -NotePropertyName $name -NotePropertyValue $value }
}

function Compare-Version([string]$a, [string]$b) {
  $pa = @(($a -replace '^[vV]', '') -split '[.-]' | ForEach-Object { [int]("0" + ($_ -replace '\D', '')) })
  $pb = @(($b -replace '^[vV]', '') -split '[.-]' | ForEach-Object { [int]("0" + ($_ -replace '\D', '')) })
  for ($i = 0; $i -lt [Math]::Max($pa.Count, $pb.Count); $i++) {
    $x = if ($i -lt $pa.Count) { $pa[$i] } else { 0 }
    $y = if ($i -lt $pb.Count) { $pb[$i] } else { 0 }
    if ($x -ne $y) { return [Math]::Sign($x - $y) }
  }
  return 0
}

# ----------------------------------------------------------- saved state ---

function Read-InstallState {
  $s = @{ channel = ''; position = 'bottom-left'; duration = 0; color = 'rainbow'; streamerbotDir = '';
    chat = $true; rewards = $true; discord = $true; lbPosition = 'top-right'; lbCount = 5; version = '' }
  $f = Join-Path $InstallRoot 'install.json'
  if (Test-Path $f) {
    $s.discord = $false   # installed before Discord existed: only add it when ticked
    try {
      $j = Read-Text $f | ConvertFrom-Json
      foreach ($p in $j.PSObject.Properties) { $s[$p.Name] = $p.Value }
    } catch { }
  } else {
    # Upgrading from the standalone Chat Highlight installer: reuse its settings.
    $old = Join-Path $OldChatHighlightDir 'config.js'
    if (Test-Path $old) {
      $t = Read-Text $old
      if ($t -match 'channel:\s*"([^"]*)"') { $s.channel = $Matches[1] }
      if ($t -match 'position:\s*"([^"]*)"') { $s.position = $Matches[1] }
      if ($t -match 'duration:\s*(\d+)') { $s.duration = [int]$Matches[1] }
      if ($t -match 'color:\s*"([^"]*)"') { $s.color = $Matches[1] }
    }
  }
  return $s
}

function Save-InstallState([hashtable]$s) {
  $s.version = $Package.version
  $s.repo = $Package.repo
  $s.updatedAt = (Get-Date).ToString('s')
  Write-Text (Join-Path $InstallRoot 'install.json') (([pscustomobject]$s) | ConvertTo-Json)
}

# -------------------------------------------------------- app processes ---

function Get-ObsProcess { @(Get-Process -Name obs64, obs32, obs -ErrorAction SilentlyContinue) }

function Find-ObsExe {
  $candidates = @()
  $reg = Get-ItemProperty 'HKLM:\SOFTWARE\OBS Studio' -ErrorAction SilentlyContinue
  if ($reg -and $reg.'(default)') { $candidates += Join-Path $reg.'(default)' 'bin\64bit\obs64.exe' }
  $candidates += Join-Path $env:ProgramFiles 'obs-studio\bin\64bit\obs64.exe'
  $candidates += Join-Path ${env:ProgramFiles(x86)} 'Steam\steamapps\common\OBS Studio\bin\64bit\obs64.exe'
  foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { return $c } }
  return $null
}

function Wait-Exit([scriptblock]$getProcs, [int]$seconds) {
  for ($i = 0; $i -lt $seconds * 2; $i++) {
    Start-Sleep -Milliseconds 500
    if (-not $Silent) { [System.Windows.Forms.Application]::DoEvents() }
    if ((& $getProcs).Count -eq 0) { return $true }
  }
  return $false
}

# OBS and Streamer.bot rewrite their settings on exit, so they must be closed while we edit.
function Close-Apps([bool]$needSb, [string]$sbDir) {
  if ($SkipProcessCheck) { return $true }
  $obs = Get-ObsProcess
  $sb = if ($needSb) { Get-StreamerBotProcess $sbDir } else { @() }
  if ($obs.Count -eq 0 -and $sb.Count -eq 0) { return $true }
  $names = @(); if ($obs.Count) { $names += 'OBS' }; if ($sb.Count) { $names += 'Streamer.bot' }
  if (-not (Confirm-Action ("$($names -join ' and ') must be closed so setup can change their settings.`n`nClose them now? (If you're live, choose No and run setup after your stream.)"))) {
    return $false
  }
  if ($obs.Count) {
    Write-Log 'Closing OBS...'
    foreach ($p in $obs) { [void]$p.CloseMainWindow() }
    if (-not (Wait-Exit { Get-ObsProcess } 30)) { Write-Log 'OBS did not close (it may be asking a question). Close it and try again.'; return $false }
  }
  if ($sb.Count) {
    Write-Log 'Closing Streamer.bot...'
    foreach ($p in $sb) { [void]$p.CloseMainWindow() }
    while (-not (Wait-Exit { Get-StreamerBotProcess $sbDir } 15)) {
      if (-not (Confirm-Action "Streamer.bot is still running (it may be minimized to the system tray).`n`nRight-click its tray icon, choose Exit, then click OK." 'OKCancel')) { return $false }
    }
  }
  return $true
}

# ------------------------------------------------------------- OBS config ---

function Get-UiIniPath {
  $user = Join-Path $ObsConfigDir 'user.ini'      # OBS 31+
  if (Test-Path $user) { return $user }
  return (Join-Path $ObsConfigDir 'global.ini')
}

# Adds/replaces (or with $url = $null removes) one custom browser dock.
function Update-DockList([string]$iniPath, [string]$title, [string]$pattern, [string]$url) {
  $raw = if (Test-Path $iniPath) { Read-Text $iniPath } else { '' }
  $nl = if ($raw -match "`r`n") { "`r`n" } else { "`n" }
  $lines = New-Object System.Collections.Generic.List[string]
  if ($raw.Length) { $lines.AddRange([string[]]($raw -split "`r?`n")) }

  $sec = $lines.IndexOf('[BasicWindow]')
  if ($sec -lt 0) {
    if (-not $url) { return }
    if ($lines.Count -and $lines[$lines.Count - 1] -ne '') { $lines.Add('') }
    $lines.Add('[BasicWindow]')
    $sec = $lines.Count - 1
  }
  $end = $lines.Count
  for ($i = $sec + 1; $i -lt $lines.Count; $i++) { if ($lines[$i].StartsWith('[')) { $end = $i; break } }
  $keyIdx = -1
  for ($i = $sec + 1; $i -lt $end; $i++) { if ($lines[$i].StartsWith('ExtraBrowserDocks=')) { $keyIdx = $i; break } }

  $docks = @()
  if ($keyIdx -ge 0) {
    $json = $lines[$keyIdx].Substring('ExtraBrowserDocks='.Length).Trim()
    if ($json) { $parsed = ConvertFrom-Json $json; $docks = @($parsed | ForEach-Object { $_ }) }
  }
  $docks = @($docks | Where-Object { $_ -and $_.title -ne $title -and ([string]$_.url) -notmatch $pattern })
  if ($url) { $docks += [pscustomobject]@{ title = $title; url = $url; uuid = [guid]::NewGuid().ToString('N') } }
  $value = if ($docks.Count) { ConvertTo-Json -InputObject @($docks) -Compress -Depth 5 } else { '[]' }
  $line = 'ExtraBrowserDocks=' + $value
  if ($keyIdx -ge 0) { $lines[$keyIdx] = $line }
  else {
    $at = $end
    while ($at -gt $sec + 1 -and $lines[$at - 1] -eq '') { $at-- }
    $lines.Insert($at, $line)
  }
  Write-Text $iniPath ($lines -join $nl)
}

function Enable-ObsWebSocket {
  $dir = Join-Path $ObsConfigDir 'plugin_config\obs-websocket'
  $file = Join-Path $dir 'config.json'
  $cfg = $null
  if (Test-Path $file) { try { $cfg = ConvertFrom-Json (Read-Text $file) } catch { $cfg = $null } }
  if (-not $cfg) { $cfg = New-Object psobject }
  $port = 4455
  if ($cfg.PSObject.Properties['server_port'] -and [int]$cfg.server_port -gt 0) { $port = [int]$cfg.server_port }
  $authRequired = $true
  if ($cfg.PSObject.Properties['auth_required']) { $authRequired = [bool]$cfg.auth_required }
  $password = ''
  if ($cfg.PSObject.Properties['server_password']) { $password = [string]$cfg.server_password }
  $created = $false
  if ($authRequired -and -not $password) { $password = New-Password; $created = $true }
  Set-Prop $cfg 'server_enabled' $true
  Set-Prop $cfg 'server_port' $port
  Set-Prop $cfg 'auth_required' $authRequired
  Set-Prop $cfg 'server_password' $password
  Set-Prop $cfg 'first_load' $false   # stops OBS generating a different password on first start
  if (-not $cfg.PSObject.Properties['alerts_enabled']) { Set-Prop $cfg 'alerts_enabled' $false }
  New-Item -ItemType Directory -Force $dir | Out-Null
  Backup-Once $file
  Write-Text $file ($cfg | ConvertTo-Json -Depth 5)
  if ($created) { Write-Log '  Created an OBS WebSocket password.' } else { Write-Log '  OBS WebSocket server is on.' }
  return @{ Port = $port; Password = $(if ($authRequired) { $password } else { '' }) }
}

# Old standalone Chat Highlight lived in %LOCALAPPDATA%\ChatHighlight: point OBS
# scenes at the new location so existing overlay sources keep working.
function Move-OldChatHighlight([string]$newDir) {
  if (-not (Test-Path (Join-Path $OldChatHighlightDir 'dock.html'))) { return }
  Write-Log '  Moving your existing Chat Highlight install into Stream Tools'
  $oldFwd = ($OldChatHighlightDir -replace '\\', '/') + '/'
  $newFwd = ($newDir -replace '\\', '/') + '/'
  $oldEsc = ($OldChatHighlightDir -replace '\\', '\\') + '\\'
  $newEsc = ($newDir -replace '\\', '\\') + '\\'
  $scenes = Join-Path $ObsConfigDir 'basic\scenes'
  if (Test-Path $scenes) {
    foreach ($f in Get-ChildItem $scenes -Filter *.json -File) {
      $t = Read-Text $f.FullName
      $n = [regex]::Replace($t, [regex]::Escape($oldFwd), ($newFwd -replace '\$', '$$$$'), 'IgnoreCase')
      $n = [regex]::Replace($n, [regex]::Escape($oldEsc), ($newEsc -replace '\$', '$$$$'), 'IgnoreCase')
      if ($n -ne $t) { Backup-Once $f.FullName; Write-Text $f.FullName $n; Write-Log "    updated overlay path in scene collection '$($f.BaseName)'" }
    }
  }
  Remove-Item $OldChatHighlightDir -Recurse -Force
}

# ---------------------------------------------------------- config files ---

# $sb is $null when Streamer.bot isn't set up: chat, cheers and subs still work, donations don't.
function Write-ChatHighlightConfig([string]$dir, $obsWs, $sb, [hashtable]$s) {
  $sbJs = if ($sb) { "{ host: $(ConvertTo-JsString $sb.Host), port: $($sb.Port), password: $(ConvertTo-JsString $sb.Password) }" } else { 'null' }
  $js = @"
// Written by the Stream Tools setup wizard. Run setup again to change these.
window.CHAT_HIGHLIGHT_CONFIG = {
  obs: {
    host: "127.0.0.1",
    port: $($obsWs.Port),
    password: $(ConvertTo-JsString $obsWs.Password),
  },
  twitch: {
    channel: $(ConvertTo-JsString ([string]$s.channel).Trim()),
  },
  // Donations come through Streamer.bot. null = not set up.
  streamerbot: $sbJs,
  overlay: {
    duration: $([int]$s.duration),
    position: $(ConvertTo-JsString $s.position),
    scale: 1,
    // Ring + name bar color: "rainbow" (random each time), "platform" or "#rrggbb".
    color: $(ConvertTo-JsString $s.color),
    showAt: true,
  },
};
"@
  Write-Text (Join-Path $dir 'config.js') $js
}

function Write-RewardsConfig([string]$dir, $obsWs, $sb, [hashtable]$s) {
  $js = @"
// Written by the Stream Tools setup wizard. Run setup again to change these.
// Earn rates live in Streamer.bot: change them in the BaldCoin dock's Settings tab.
window.STREAM_REWARDS_CONFIG = {
  streamerbot: {
    host: $(ConvertTo-JsString $sb.Host),
    port: $($sb.Port),
    password: $(ConvertTo-JsString $sb.Password),
    actionId: $(ConvertTo-JsString $sb.ActionId),
  },
  obs: {
    host: "127.0.0.1",
    port: $($obsWs.Port),
    password: $(ConvertTo-JsString $obsWs.Password),
  },
  leaderboard: {
    title: "BaldCoin Leaderboard",
    count: $([int]$s.lbCount),
    // top-left | top-right | bottom-left | bottom-right | center-left | center-right
    position: $(ConvertTo-JsString $s.lbPosition),
    scale: 1,
    // "xp" (lifetime) or "coins" (current balance)
    show: "xp",
  },
};
"@
  Write-Text (Join-Path $dir 'config.js') $js
}

function Write-DiscordConfig([string]$dir, $obsWs, $sb) {
  $js = @"
// Written by the Stream Tools setup wizard. Run setup again to change these.
// The bot token is NOT here: Streamer.bot keeps it encrypted.
window.STREAM_DISCORD_CONFIG = {
  streamerbot: {
    host: $(ConvertTo-JsString $sb.Host),
    port: $($sb.Port),
    password: $(ConvertTo-JsString $sb.Password),
    actionId: $(ConvertTo-JsString $sb.ActionId),
  },
  obs: {
    host: "127.0.0.1",
    port: $($obsWs.Port),
    password: $(ConvertTo-JsString $obsWs.Password),
  },
};
"@
  Write-Text (Join-Path $dir 'config.js') $js
}

function Copy-Component([string]$name) {
  $dest = Join-Path $InstallRoot $name
  if (Test-Path $dest) { Get-ChildItem $dest -Force | Remove-Item -Recurse -Force }
  else { New-Item -ItemType Directory -Force $dest | Out-Null }
  Copy-Item (Join-Path $AppSource "$name\*") $dest -Recurse -Force
  return $dest
}

function New-Shortcut([string]$path, [string]$target, [string]$arguments, [string]$icon, [string]$desc) {
  $sh = New-Object -ComObject WScript.Shell
  $lnk = $sh.CreateShortcut($path)
  $lnk.TargetPath = $target
  $lnk.Arguments = $arguments
  $lnk.WorkingDirectory = Split-Path $target
  if ($icon) { $lnk.IconLocation = $icon }
  $lnk.Description = $desc
  $lnk.Save()
}

function Get-ShortcutPaths {
  @((Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Stream Tools.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Stream Tools.lnk'))
}

# ----------------------------------------------------------------- install ---

# $repair also switches the engine action back on, and always starts and tests it.
function Install-StreamTools([hashtable]$s, [bool]$launch, [bool]$repair = $false) {
  if (-not (Test-Path (Join-Path $AppSource 'chat-highlight\dock.html'))) {
    throw "Setup files are missing ($AppSource). Copy the whole 'Stream Tools Setup' folder, not just the .bat file."
  }
  if (-not $s.chat -and -not $s.rewards -and -not $s.discord) { throw 'Pick at least one thing to install.' }
  if (-not (Test-Path $ObsConfigDir)) {
    throw "Couldn't find OBS settings at $ObsConfigDir.`nInstall OBS Studio (28 or newer), open it once, close it, then run setup again."
  }
  $needSb = [bool]($s.rewards -or $s.discord)
  if ($needSb -and -not (Test-StreamerBotDir $s.streamerbotDir)) {
    throw "Choose your Streamer.bot folder (the one with Streamer.bot.exe in it), or untick BaldCoin and Discord."
  }
  $obsExe = Find-ObsExe
  if ($obsExe) {
    $ver = (Get-Item $obsExe).VersionInfo.ProductMajorPart
    if ($ver -and $ver -lt 28) { throw "OBS $ver is too old. Stream Tools needs OBS 28 or newer." }
  }
  if (-not (Close-Apps $needSb $s.streamerbotDir)) { Write-Log 'Setup cancelled. Nothing was changed.'; return $false }

  $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss')
  New-Item -ItemType Directory -Force $InstallRoot | Out-Null

  Write-Log '1/6  OBS WebSocket server'
  $obsWs = Enable-ObsWebSocket
  $ini = Get-UiIniPath
  Backup-Once $ini

  if ($s.chat) {
    Write-Log '2/6  Chat Highlight'
    $chatDir = Copy-Component 'chat-highlight'
    Move-OldChatHighlight $chatDir
    Write-ChatHighlightConfig $chatDir $obsWs $null $s
    Update-DockList $ini $DockDefs.chat.Title $DockDefs.chat.Pattern ([Uri](Join-Path $InstallRoot $DockDefs.chat.File)).AbsoluteUri
    Write-Log '  Files installed, dock added.'
  } else { Write-Log '2/6  Chat Highlight: skipped' }

  if ($s.rewards) {
    Write-Log "3/6  BaldCoin (Streamer.bot $(Get-StreamerBotVersion $s.streamerbotDir))"
    $dir = Copy-Component 'stream-rewards'
    $sb = Install-RewardsEngine $s.streamerbotDir $EngineSource $obsWs.Port (Join-Path $InstallRoot "backups\streamerbot-$stamp") $repair
    foreach ($c in $sb.Changes) { Write-Log "  $c" }
    Write-RewardsConfig $dir $obsWs $sb $s
    if ($s.chat) { Write-ChatHighlightConfig $chatDir $obsWs $sb $s; Write-Log '  Linked Chat Highlight to Streamer.bot for donations.' }
    Update-DockList $ini $DockDefs.rewards.Title $DockDefs.rewards.Pattern ([Uri](Join-Path $InstallRoot $DockDefs.rewards.File)).AbsoluteUri
    Write-Log '  Dock added.'
    foreach ($p in Get-StreamerBotProcess '') {
      Write-Log "  WARNING: another Streamer.bot is running from $(Split-Path $p.Path). BaldCoin was installed in $($s.streamerbotDir). If that's the wrong one, pick the right folder and install again."
    }
  } else { Write-Log '3/6  BaldCoin: skipped' }

  $dsb = $null
  if ($s.discord) {
    Write-Log '4/6  Discord'
    $dcDir = Copy-Component 'discord'
    $dsb = Install-DiscordEngine $s.streamerbotDir $DiscordEngineSource $obsWs.Port (Join-Path $InstallRoot "backups\streamerbot-$stamp-discord") $repair
    foreach ($c in $dsb.Changes) { if ($c -notmatch 'WebSocket') { Write-Log "  $c" } }
    if (-not $s.rewards) { foreach ($c in $dsb.Changes) { if ($c -match 'WebSocket') { Write-Log "  $c" } } }
    Write-DiscordConfig $dcDir $obsWs $dsb
    if ($script:PendingDiscord) {
      Save-DiscordToken $s.streamerbotDir $script:PendingDiscord.Token
      Set-DiscordGuild $s.streamerbotDir $script:PendingDiscord.GuildId
      Write-Log "  Saved the token for the bot $($script:PendingDiscord.BotName) (encrypted, this PC only)"
      $script:PendingDiscord = $null
    } elseif (Test-DiscordTokenSaved $s.streamerbotDir) { Write-Log '  Using the Discord bot already set up on this PC' }
    else { Write-Log '  No Discord bot yet: click "Set up bot..." and Install again, or set it up in the Discord dock''s Settings tab.' }
    Update-DockList $ini $DockDefs.discord.Title $DockDefs.discord.Pattern ([Uri](Join-Path $InstallRoot $DockDefs.discord.File)).AbsoluteUri
    Write-Log '  Dock added.'
  } else { Write-Log '4/6  Discord: skipped' }

  Write-Log '5/6  Saving settings and update info'
  Write-Text (Join-Path $InstallRoot 'version.js') ("// Written by Stream Tools setup.`nwindow.STREAM_TOOLS_INFO = " + (([pscustomobject]@{ version = $Package.version; repo = $Package.repo }) | ConvertTo-Json -Compress) + ";`n")
  $setupDir = Join-Path $InstallRoot 'setup'
  if ((Resolve-Path $PayloadDir).Path.TrimEnd('\') -ne $setupDir.TrimEnd('\')) {
    if (Test-Path $setupDir) { Remove-Item $setupDir -Recurse -Force }
    Copy-Item $PayloadDir $setupDir -Recurse
    Get-ChildItem $setupDir -Recurse -File | Unblock-File
  }
  Get-ChildItem $InstallRoot -Recurse -File -Include *.html, *.js, *.css | Unblock-File
  Save-InstallState $s

  if (-not $NoShortcuts) {
    Write-Log '6/6  Start menu + desktop shortcut "Stream Tools"'
    $ps = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $argsLine = "-NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File `"$setupDir\setup.ps1`""
    $icon = if ($obsExe) { "$obsExe,0" } else { $null }
    foreach ($p in Get-ShortcutPaths) { New-Shortcut $p $ps $argsLine $icon 'Stream Tools: settings, updates, uninstall' }
  }

  Write-Log ''
  if ($launch -and $needSb) {
    Write-Log 'Starting Streamer.bot and testing (up to a couple of minutes)...'
    $since = Get-Date
    Start-Process -FilePath (Join-Path $s.streamerbotDir 'Streamer.bot.exe') -WorkingDirectory $s.streamerbotDir
    if ($s.rewards) {
      $test = Test-RewardsEngine $sb $s.streamerbotDir $since
      if ($test.Ok) { Write-Log "  OK: $($test.Message)" }
      else {
        Write-Log "  PROBLEM: $($test.Message)"
        foreach ($d in $test.Details) { Write-Log "    $d" }
        if (-not $repair) { Write-Log '  Click Repair BaldCoin to reinstall the engine, switch it on and test it again.' }
        else { Write-Log "  The log is in $($s.streamerbotDir)\logs. Send it along with this text to get this fixed." }
      }
    }
    if ($s.discord) {
      $test = Test-DiscordEngine $dsb $s.streamerbotDir $since
      if (-not $test.Ok) {
        Write-Log "  PROBLEM: $($test.Message)"
        foreach ($d in $test.Details) { Write-Log "    $d" }
        Write-Log "  The log is in $($s.streamerbotDir)\logs."
      } else {
        Write-Log "  OK: $($test.Message)"
        # Give it a few seconds to log in to Discord, then say how that went.
        $st = Wait-DiscordConnected $dsb $s.streamerbotDir $test.Status
        if ($st.state -eq 'connected') { Write-Log "  Discord: connected as $($st.bot.name)$(if ($st.guild) { " in $($st.guild.name)" })" }
        elseif ($st.state -ne 'no-token') { Write-Log "  Discord: $($st.detail)" }
      }
    }
    Write-Log ''
  }
  Write-Log "Done! Stream Tools $($Package.version) is installed. In OBS:"
  if ($s.chat) { Write-Log '  - Chat Highlight dock: click "Add to current scene", then press Test.' }
  if ($s.rewards) { Write-Log '  - BaldCoin dock: click "Add to current scene" for the leaderboard.' }
  if ($s.discord) { Write-Log '  - Discord dock: pick your channel tabs in its Settings tab.' }
  Write-Log '  Docks hidden? Use the Docks menu in OBS.'
  Write-Log '  Settings/updates later: Start menu > Stream Tools.'

  if ($launch -and $obsExe) {
    Write-Log 'Starting OBS...'
    Start-Process -FilePath $obsExe -WorkingDirectory (Split-Path $obsExe)
  }
  return $true
}

function Uninstall-StreamTools([hashtable]$s) {
  $sbDir = [string]$s.streamerbotDir
  $hasSb = Test-StreamerBotDir $sbDir
  if (-not (Close-Apps $hasSb $sbDir)) { Write-Log 'Uninstall cancelled. Nothing was changed.'; return $false }
  Write-Log 'Removing OBS docks'
  foreach ($name in 'user.ini', 'global.ini') {
    $ini = Join-Path $ObsConfigDir $name
    if (-not (Test-Path $ini)) { continue }
    foreach ($d in $DockDefs.Values) { Update-DockList $ini $d.Title $d.Pattern $null }
  }
  if ($hasSb) {
    $bak = Join-Path $env:TEMP ("streamtools-uninstall-" + (Get-Date).ToString('yyyyMMddHHmmss'))
    Write-Log 'Removing the Stream Rewards Engine action from Streamer.bot'
    [void](Uninstall-RewardsEngine $sbDir $bak)
    Write-Log 'Removing the Stream Tools Discord action from Streamer.bot'
    [void](Uninstall-DiscordEngine $sbDir $bak)
  }
  foreach ($p in Get-ShortcutPaths) { if (Test-Path $p) { Remove-Item $p -Force } }
  Write-Log "Deleting $InstallRoot"
  # The wizard may be running from InstallRoot\setup; delete everything else now.
  Get-ChildItem $InstallRoot -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne 'setup' } | Remove-Item -Recurse -Force
  $setupDir = Join-Path $InstallRoot 'setup'
  if ((Resolve-Path $PayloadDir).Path.TrimEnd('\') -ne $setupDir.TrimEnd('\')) { Remove-Item $InstallRoot -Recurse -Force -ErrorAction SilentlyContinue }
  else { Start-Process cmd.exe -ArgumentList "/c timeout /t 3 >nul & rmdir /s /q `"$InstallRoot`"" -WindowStyle Hidden }
  Write-Log ''
  Write-Log 'Uninstalled. Delete the overlay sources from your OBS scenes if you added them.'
  if ($hasSb) { Write-Log "BaldCoin balances were kept in $sbDir\data\stream-rewards (delete that folder to erase them)." }
  if ($hasSb -and (Test-Path (Join-Path $sbDir 'data\stream-discord'))) { Write-Log "Discord settings were kept in $sbDir\data\stream-discord (the bot token was deleted)." }
  return $true
}

# ----------------------------------------------------------------- updates ---

function Get-LatestRelease {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  return Invoke-RestMethod -Uri "https://api.github.com/repos/$($Package.repo)/releases/latest" -Headers @{ 'User-Agent' = 'StreamTools-Updater'; Accept = 'application/vnd.github+json' } -TimeoutSec 20
}

# Returns $true if a newer version was launched (caller should close).
function Start-Update {
  Write-Log "Checking GitHub ($($Package.repo)) for updates..."
  try { $rel = Get-LatestRelease }
  catch { Write-Log "Couldn't reach GitHub: $($_.Exception.Message)"; return $false }
  $tag = [string]$rel.tag_name
  if ((Compare-Version $tag $Package.version) -le 0) { Write-Log "You're up to date (v$($Package.version))."; return $false }
  $asset = @($rel.assets | Where-Object { $_.name -eq $Package.asset }) | Select-Object -First 1
  if (-not $asset) { Write-Log "Release $tag has no $($Package.asset) attached."; return $false }
  $notes = ([string]$rel.body).Trim()
  if ($notes.Length -gt 600) { $notes = $notes.Substring(0, 600) + '...' }
  if (-not $Silent -and -not (Confirm-Action "Stream Tools $tag is available (you have v$($Package.version)).`n`n$notes`n`nDownload and install it now?")) { return $false }
  $work = Join-Path $env:TEMP "StreamToolsUpdate\$tag"
  if (Test-Path $work) { Remove-Item $work -Recurse -Force }
  New-Item -ItemType Directory -Force $work | Out-Null
  $zip = Join-Path $work $asset.name
  Write-Log "Downloading $tag..."
  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zip -UseBasicParsing -Headers @{ 'User-Agent' = 'StreamTools-Updater' }
  Expand-Archive -Path $zip -DestinationPath (Join-Path $work 'x') -Force
  $newSetup = Get-ChildItem (Join-Path $work 'x') -Recurse -Filter setup.ps1 | Where-Object { $_.Directory.Name -eq 'files' } | Select-Object -First 1
  if (-not $newSetup) { Write-Log 'The download did not contain a Stream Tools setup.'; return $false }
  Get-ChildItem (Join-Path $work 'x') -Recurse -File | Unblock-File
  Write-Log "Starting the $tag installer..."
  Start-Process -FilePath (Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-WindowStyle', 'Hidden', '-File', "`"$($newSetup.FullName)`"", '-AutoInstall')
  return $true
}

# --------------------------------------------------------------------- UI ---

$Positions = [ordered]@{ 'Bottom left' = 'bottom-left'; 'Bottom center' = 'bottom-center'; 'Bottom right' = 'bottom-right';
  'Top left' = 'top-left'; 'Top center' = 'top-center'; 'Top right' = 'top-right'; 'Center' = 'center' }
$Durations = [ordered]@{ 'Until I hide it' = 0; '8 seconds' = 8; '15 seconds' = 15; '30 seconds' = 30; '1 minute' = 60 }
$LbPositions = [ordered]@{ 'Top right' = 'top-right'; 'Top left' = 'top-left'; 'Middle right' = 'center-right'; 'Middle left' = 'center-left';
  'Bottom right' = 'bottom-right'; 'Bottom left' = 'bottom-left' }

function Show-Wizard {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  try {
    Add-Type -Namespace StreamTools -Name Dpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
    [void][StreamTools.Dpi]::SetProcessDPIAware()
  } catch { }
  [System.Windows.Forms.Application]::EnableVisualStyles()

  $st = Read-InstallState
  if ($StreamerBotDir) { $st.streamerbotDir = $StreamerBotDir }
  $installed = Test-Path (Join-Path $InstallRoot 'install.json')
  $font = New-Object System.Drawing.Font('Segoe UI', 9.75)
  $bold = New-Object System.Drawing.Font('Segoe UI Semibold', 10.5)
  $gold = [System.Drawing.Color]::FromArgb(255, 193, 7)

  $form = New-Object System.Windows.Forms.Form
  $script:Form = $form
  $form.SuspendLayout()
  $form.AutoScaleDimensions = New-Object System.Drawing.SizeF(96, 96)
  $form.AutoScaleMode = 'Dpi'
  $form.Text = 'Stream Tools Setup'
  $form.ClientSize = New-Object System.Drawing.Size(540, 694)
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.StartPosition = 'CenterScreen'
  $form.Font = $font
  $form.BackColor = [System.Drawing.Color]::White

  $header = New-Object System.Windows.Forms.Panel
  $header.SetBounds(0, 0, 540, 74)
  $header.BackColor = [System.Drawing.Color]::FromArgb(36, 31, 58)
  $title = New-Object System.Windows.Forms.Label
  $title.Text = 'Stream Tools'
  $title.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 17)
  $title.ForeColor = [System.Drawing.Color]::White
  $title.SetBounds(22, 8, 300, 36)
  $sub = New-Object System.Windows.Forms.Label
  $sub.Text = 'Chat Highlight, BaldCoin rewards and Discord for OBS'
  $sub.ForeColor = [System.Drawing.Color]::FromArgb(201, 195, 255)
  $sub.SetBounds(24, 44, 360, 22)
  $ver = New-Object System.Windows.Forms.Label
  $ver.Text = "v$($Package.version)"
  $ver.ForeColor = [System.Drawing.Color]::FromArgb(201, 195, 255)
  $ver.TextAlign = 'MiddleRight'
  $ver.SetBounds(400, 44, 116, 22)
  $header.Controls.AddRange(@($title, $sub, $ver))

  function New-Label($text, $x, $y, $w) {
    $l = New-Object System.Windows.Forms.Label
    $l.Text = $text; $l.SetBounds($x, $y, $w, 20)
    return $l
  }
  function New-Combo($items, $selectedValue, $x, $y, $w) {
    $c = New-Object System.Windows.Forms.ComboBox
    $c.DropDownStyle = 'DropDownList'
    $c.SetBounds($x, $y, $w, 26)
    [void]$c.Items.AddRange([object[]]@($items.Keys))
    $c.SelectedIndex = [Math]::Max(0, [array]::IndexOf([object[]]@($items.Values), $selectedValue))
    return $c
  }

  # --- Chat Highlight
  $chkChat = New-Object System.Windows.Forms.CheckBox
  $chkChat.Text = 'Chat Highlight'; $chkChat.Font = $bold; $chkChat.Checked = [bool]$st.chat
  $chkChat.SetBounds(22, 88, 300, 26)
  $lblCh = New-Label 'Twitch channel' 42 116 170
  $txtChannel = New-Object System.Windows.Forms.TextBox
  $txtChannel.SetBounds(42, 137, 170, 26); $txtChannel.Text = [string]$st.channel
  $lblPos = New-Label 'Pop-up position' 222 116 150
  $cmbPos = New-Combo $Positions $st.position 222 137 146
  $lblDur = New-Label 'Stays on screen' 376 116 150
  $cmbDur = New-Combo $Durations ([int]$st.duration) 376 137 140

  # --- BaldCoin
  $chkRewards = New-Object System.Windows.Forms.CheckBox
  $chkRewards.Text = 'BaldCoin rewards (uses Streamer.bot)'; $chkRewards.Font = $bold; $chkRewards.Checked = [bool]$st.rewards
  $chkRewards.SetBounds(22, 180, 400, 26)
  $lblSb = New-Label 'Streamer.bot folder (for BaldCoin and Discord)' 42 208 400
  $txtSb = New-Object System.Windows.Forms.TextBox
  $txtSb.SetBounds(42, 229, 388, 26); $txtSb.Text = [string]$st.streamerbotDir
  $btnBrowse = New-Object System.Windows.Forms.Button
  $btnBrowse.Text = 'Browse...'; $btnBrowse.SetBounds(436, 228, 80, 28)
  $lblSbStatus = New-Label '' 42 258 474
  $lblLb = New-Label 'Leaderboard position' 42 284 170
  $cmbLb = New-Combo $LbPositions $st.lbPosition 42 305 170
  $lblCount = New-Label 'Show top' 222 284 100
  $counts = [ordered]@{ '3' = 3; '5' = 5; '8' = 8; '10' = 10 }
  $cmbCount = New-Combo $counts ([int]$st.lbCount) 222 305 70

  # --- Discord
  $chkDiscord = New-Object System.Windows.Forms.CheckBox
  $chkDiscord.Text = 'Discord (uses Streamer.bot and your own Discord bot)'; $chkDiscord.Font = $bold; $chkDiscord.Checked = [bool]$st.discord
  $chkDiscord.SetBounds(22, 346, 480, 26)
  $lblDc = New-Label '' 42 376 330
  $lblDc.Height = 40
  $btnDc = New-Object System.Windows.Forms.Button
  $btnDc.Text = 'Set up bot...'; $btnDc.SetBounds(376, 374, 140, 30)

  $chkLaunch = New-Object System.Windows.Forms.CheckBox
  $chkLaunch.Text = 'Open OBS and Streamer.bot when done'; $chkLaunch.Checked = $true
  $chkLaunch.SetBounds(22, 430, 340, 24)
  $btnRepair = New-Object System.Windows.Forms.Button
  $btnRepair.Text = 'Repair BaldCoin'; $btnRepair.SetBounds(376, 426, 140, 30); $btnRepair.Enabled = $installed

  $log = New-Object System.Windows.Forms.TextBox
  $log.Multiline = $true; $log.ReadOnly = $true; $log.ScrollBars = 'Vertical'
  $log.BackColor = [System.Drawing.Color]::FromArgb(246, 245, 251)
  $log.Font = New-Object System.Drawing.Font('Consolas', 9)
  $log.SetBounds(22, 462, 494, 170)
  $log.Text = "Ready. OBS and Streamer.bot will be closed during setup, so don't run this while live." + [Environment]::NewLine
  $script:LogBox = $log

  $btnUninstall = New-Object System.Windows.Forms.Button
  $btnUninstall.Text = 'Uninstall'; $btnUninstall.SetBounds(22, 646, 90, 34); $btnUninstall.Enabled = $installed
  $btnUpdate = New-Object System.Windows.Forms.Button
  $btnUpdate.Text = 'Check for updates'; $btnUpdate.SetBounds(118, 646, 140, 34)
  $btnInstall = New-Object System.Windows.Forms.Button
  $btnInstall.Text = $(if ($installed) { 'Update / Save' } else { 'Install' })
  $btnInstall.SetBounds(296, 646, 112, 34)
  $btnInstall.BackColor = $gold; $btnInstall.FlatStyle = 'Flat'; $btnInstall.FlatAppearance.BorderSize = 0
  $btnInstall.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 9.75)
  $btnClose = New-Object System.Windows.Forms.Button
  $btnClose.Text = 'Close'; $btnClose.SetBounds(416, 646, 100, 34)
  $form.AcceptButton = $btnInstall
  $form.CancelButton = $btnClose

  $refreshSb = {
    $d = $txtSb.Text.Trim()
    if (-not $d) { $lblSbStatus.ForeColor = [System.Drawing.Color]::Firebrick; $lblSbStatus.Text = 'Streamer.bot not found yet. Click Browse and pick its folder.' }
    elseif (Test-StreamerBotDir $d) { $lblSbStatus.ForeColor = [System.Drawing.Color]::SeaGreen; $lblSbStatus.Text = "Found Streamer.bot $(Get-StreamerBotVersion $d)" }
    else { $lblSbStatus.ForeColor = [System.Drawing.Color]::Firebrick; $lblSbStatus.Text = "That folder doesn't contain Streamer.bot.exe." }
  }
  $refreshDc = {
    $d = $txtSb.Text.Trim()
    if ($script:PendingDiscord) {
      $lblDc.ForeColor = [System.Drawing.Color]::SeaGreen
      $where = if ($script:PendingDiscord.GuildName) { " in $($script:PendingDiscord.GuildName)" } else { '' }
      $lblDc.Text = "Bot ready: $($script:PendingDiscord.BotName)$where. It's saved when you click $($btnInstall.Text)."
      $btnDc.Text = 'Change bot...'
    } elseif (Test-DiscordTokenSaved $d) {
      $lblDc.ForeColor = [System.Drawing.Color]::SeaGreen
      $lblDc.Text = 'A Discord bot is already set up on this PC.'
      $btnDc.Text = 'Change bot...'
    } else {
      $lblDc.ForeColor = [System.Drawing.Color]::DimGray
      $lblDc.Text = 'No bot yet. Click Set up bot... to make one or enter its token (or do it later in the Discord dock).'
      $btnDc.Text = 'Set up bot...'
    }
  }
  $syncEnabled = {
    foreach ($c in @($txtChannel, $cmbPos, $cmbDur)) { $c.Enabled = $chkChat.Checked }
    foreach ($c in @($cmbLb, $cmbCount)) { $c.Enabled = $chkRewards.Checked }
    foreach ($c in @($txtSb, $btnBrowse)) { $c.Enabled = $chkRewards.Checked -or $chkDiscord.Checked }
    foreach ($c in @($lblDc, $btnDc)) { $c.Enabled = $chkDiscord.Checked }
  }
  $chkChat.Add_CheckedChanged($syncEnabled)
  $chkRewards.Add_CheckedChanged($syncEnabled)
  $chkDiscord.Add_CheckedChanged($syncEnabled)
  $txtSb.Add_TextChanged($refreshSb)
  $txtSb.Add_TextChanged($refreshDc)
  $btnDc.Add_Click({
    $r = Show-DiscordSetup $form
    if ($r) { $script:PendingDiscord = $r }
    & $refreshDc
  })
  $btnBrowse.Add_Click({
    $dlg = New-Object System.Windows.Forms.OpenFileDialog
    $dlg.Title = 'Find Streamer.bot.exe'
    $dlg.Filter = 'Streamer.bot|Streamer.bot.exe'
    if ($txtSb.Text -and (Test-Path $txtSb.Text)) { $dlg.InitialDirectory = $txtSb.Text }
    if ($dlg.ShowDialog() -eq 'OK') { $txtSb.Text = Split-Path $dlg.FileName }
  })

  $setBusy = {
    param($busy)
    foreach ($c in @($btnInstall, $btnUninstall, $btnUpdate, $btnRepair, $btnClose, $chkChat, $chkRewards, $chkDiscord, $chkLaunch)) { $c.Enabled = -not $busy }
    if (-not $busy) { & $syncEnabled; & $refreshDc; $btnUninstall.Enabled = $btnRepair.Enabled = Test-Path (Join-Path $InstallRoot 'install.json') }
    else { foreach ($c in @($txtChannel, $cmbPos, $cmbDur, $txtSb, $btnBrowse, $cmbLb, $cmbCount, $btnDc)) { $c.Enabled = $false } }
    $form.UseWaitCursor = $busy
  }

  $runInstall = {
    param([bool]$repair)
    if ($repair) { $chkRewards.Checked = $true }
    $s = Read-InstallState
    $s.chat = $chkChat.Checked
    $s.rewards = $chkRewards.Checked
    $s.discord = $chkDiscord.Checked
    $s.channel = $txtChannel.Text.Trim()
    $s.position = $Positions[$cmbPos.SelectedItem]
    $s.duration = $Durations[$cmbDur.SelectedItem]
    $s.streamerbotDir = $txtSb.Text.Trim()
    $s.lbPosition = $LbPositions[$cmbLb.SelectedItem]
    $s.lbCount = $counts[$cmbCount.SelectedItem]
    if ($s.chat -and -not $s.channel) {
      if (-not (Confirm-Action "You didn't enter a Twitch channel for Chat Highlight. You can type it in the dock later.`n`nContinue anyway?")) { return }
    }
    & $setBusy $true
    $log.Clear()
    try {
      if (Install-StreamTools $s ($chkLaunch.Checked -or $repair) $repair) { $btnInstall.Text = 'Update / Save' }
    } catch {
      Write-Log ''
      Write-Log ('ERROR: ' + $_.Exception.Message)
      [void][System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Stream Tools Setup', 'OK', 'Error')
    } finally { & $setBusy $false }
  }
  $btnInstall.Add_Click({ & $runInstall $false })
  $btnRepair.Add_Click({ & $runInstall $true })

  $btnUninstall.Add_Click({
    if (-not (Confirm-Action "Remove Stream Tools from this PC, OBS and Streamer.bot?`n`n(BaldCoin balances are kept unless you delete them yourself. The saved Discord bot token is deleted.)")) { return }
    & $setBusy $true
    $log.Clear()
    try {
      $s = Read-InstallState
      if ($txtSb.Text.Trim()) { $s.streamerbotDir = $txtSb.Text.Trim() }
      if (Uninstall-StreamTools $s) { $btnInstall.Text = 'Install' }
    } catch { Write-Log ('ERROR: ' + $_.Exception.Message) }
    finally { & $setBusy $false }
  })

  $btnUpdate.Add_Click({
    & $setBusy $true
    try { if (Start-Update) { $form.Close(); return } }
    catch { Write-Log ('ERROR: ' + $_.Exception.Message) }
    finally { if (-not $form.IsDisposed) { & $setBusy $false } }
  })

  $btnClose.Add_Click({ $form.Close() })

  $form.Controls.AddRange(@($header, $chkChat, $lblCh, $txtChannel, $lblPos, $cmbPos, $lblDur, $cmbDur,
      $chkRewards, $lblSb, $txtSb, $btnBrowse, $lblSbStatus, $lblLb, $cmbLb, $lblCount, $cmbCount,
      $chkDiscord, $lblDc, $btnDc, $chkLaunch, $btnRepair, $log, $btnUninstall, $btnUpdate, $btnInstall, $btnClose))
  $form.ResumeLayout($false)
  $form.PerformLayout()
  & $syncEnabled
  & $refreshSb
  & $refreshDc

  $form.Add_Shown({
    if (-not (Test-StreamerBotDir $txtSb.Text.Trim())) {
      $lblSbStatus.ForeColor = [System.Drawing.Color]::DimGray
      $lblSbStatus.Text = 'Looking for Streamer.bot...'
      [System.Windows.Forms.Application]::DoEvents()
      $found = Find-StreamerBotDirs $st.streamerbotDir   # already a list; @() would nest it
      if ($found.Count) { $txtSb.Text = $found[0] }
      & $refreshSb
    }
    if ($AutoInstall) {
      Write-Log "Installing update v$($Package.version) with your saved settings..."
      & $runInstall $false
    }
  })
  if ($Preview) {
    & $syncEnabled
    Save-FormPicture $form (Join-Path $Preview 'setup-main.png')
    [void](Show-DiscordSetup $form $Preview)
    return
  }
  [void]$form.ShowDialog()
}

# Draws a window to a PNG. It is shown far off-screen first: Windows only paints shown windows.
function Save-FormPicture($ctl, [string]$path) {
  if (-not $ctl.Visible) {
    $ctl.StartPosition = 'Manual'; $ctl.ShowInTaskbar = $false
    $ctl.Location = New-Object System.Drawing.Point -20000, -20000
    $ctl.Show()
  }
  [System.Windows.Forms.Application]::DoEvents()
  $bmp = New-Object System.Drawing.Bitmap $ctl.Width, $ctl.Height
  $ctl.DrawToBitmap($bmp, (New-Object System.Drawing.Rectangle 0, 0, $ctl.Width, $ctl.Height))
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

# ------------------------------------------------------------------- main ---

if ($Silent) {
  Add-Type -AssemblyName System.Windows.Forms
  $s = Read-InstallState
  if ($StreamerBotDir) { $s.streamerbotDir = $StreamerBotDir }
  elseif ((-not $NoRewards -or -not $NoDiscord) -and -not (Test-StreamerBotDir $s.streamerbotDir)) { $f = Find-StreamerBotDirs $s.streamerbotDir; if ($f.Count) { $s.streamerbotDir = $f[0] } }
  if ($null -ne $Channel -and $Channel -ne '') { $s.channel = $Channel }
  if ($Position) { $s.position = $Position }
  if ($Duration -ge 0) { $s.duration = $Duration }
  $s.chat = -not $NoChatHighlight
  $s.rewards = -not $NoRewards
  $s.discord = -not $NoDiscord
  if ($Uninstall) { $ok = Uninstall-StreamTools $s }
  else { $ok = Install-StreamTools $s (-not $NoLaunch) ([bool]$Repair) }
  if (-not $ok) { exit 1 }
} else {
  try { Show-Wizard }
  catch {
    Add-Type -AssemblyName System.Windows.Forms
    [void][System.Windows.Forms.MessageBox]::Show("Setup hit an unexpected error:`n`n$($_.Exception.Message)", 'Stream Tools Setup', 'OK', 'Error')
  }
}

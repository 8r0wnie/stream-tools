# Discord bot setup for the Stream Tools installer: walks the person through making
# a bot in Discord's developer portal, checks the token with Discord, and builds the
# invite link. The token is only kept in memory here; setup.ps1 saves it encrypted
# into Streamer.bot's data folder (see Save-DiscordToken in streamerbot.ps1).
# ASCII only: Windows PowerShell reads BOM-less files as ANSI.

$script:DiscordApi = 'https://discord.com/api/v10'
$script:DiscordPortal = 'https://discord.com/developers/applications'
# View channels, send messages, embed links, attach files, read history, send in threads (same as the engine).
$script:DiscordPermissions = '274878024704'

function Invoke-DiscordApi([string]$token, [string]$path) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $headers = @{ Authorization = "Bot $token"; 'User-Agent' = "DiscordBot (https://github.com/$($Package.repo), $($Package.version))" }
  return Invoke-RestMethod -Uri ($script:DiscordApi + $path) -Headers $headers -TimeoutSec 20
}

function Get-HttpStatus($err) {
  try { return [int]$err.Exception.Response.StatusCode } catch { return 0 }
}

# Same rules as the engine: three dot-separated pieces, "Bot " and quotes allowed around it.
function ConvertTo-CleanToken([string]$raw) {
  if (-not $raw) { return $null }
  $t = $raw.Trim().Trim('"', "'").Trim()
  if ($t -match '^(?i)bot\s+') { $t = ($t -replace '^(?i)bot\s+', '').Trim() }
  if ($t.Length -lt 50 -or $t.Length -gt 200) { return $null }
  if ($t -notmatch '^[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+$') { return $null }
  return $t
}

# Checks a token with Discord. Returns @{ Ok; Message; BotName; AppId; Members; Content }.
function Test-DiscordToken([string]$token) {
  try { $me = Invoke-DiscordApi $token '/users/@me' }
  catch {
    $code = Get-HttpStatus $_
    if ($code -eq 401) { return @{ Ok = $false; Message = "Discord says that token isn't valid. It may have been reset after you copied it. Click Reset Token again, Copy, and paste the new one." } }
    return @{ Ok = $false; Message = "Couldn't reach Discord: $($_.Exception.Message)" }
  }
  try { $app = Invoke-DiscordApi $token '/oauth2/applications/@me' }
  catch { return @{ Ok = $false; Message = "Couldn't read the bot's settings from Discord: $($_.Exception.Message)" } }
  $flags = [long]$app.flags
  $members = ($flags -band ((1L -shl 14) -bor (1L -shl 15))) -ne 0
  $content = ($flags -band ((1L -shl 18) -bor (1L -shl 19))) -ne 0
  $name = if ($me.global_name) { [string]$me.global_name } else { [string]$me.username }
  return @{ Ok = $true; BotName = $name; AppId = [string]$app.id; Members = $members; Content = $content; Message = '' }
}

function Get-DiscordInviteUrl([string]$appId) {
  return "https://discord.com/oauth2/authorize?client_id=$appId&scope=bot%20applications.commands&permissions=$($script:DiscordPermissions)"
}

# The guided setup window. Returns @{ Token; BotName; GuildId; GuildName } or $null if cancelled.
# With $previewDir it draws every page to a PNG there instead of showing anything.
function Show-DiscordSetup($owner, [string]$previewDir = '') {
  $result = @{ Token = $null; BotName = ''; AppId = ''; GuildId = ''; GuildName = ''; Guilds = @() }
  $font = New-Object System.Drawing.Font('Segoe UI', 9.75)
  $bold = New-Object System.Drawing.Font('Segoe UI Semibold', 12)
  $blurple = [System.Drawing.Color]::FromArgb(88, 101, 242)

  $f = New-Object System.Windows.Forms.Form
  $f.AutoScaleDimensions = New-Object System.Drawing.SizeF(96, 96)
  $f.AutoScaleMode = 'Dpi'
  $f.Text = 'Set up your Discord bot'
  $f.ClientSize = New-Object System.Drawing.Size(560, 470)
  $f.FormBorderStyle = 'FixedDialog'
  $f.MaximizeBox = $false; $f.MinimizeBox = $false
  $f.StartPosition = 'CenterParent'
  $f.Font = $font
  $f.BackColor = [System.Drawing.Color]::White

  $title = New-Object System.Windows.Forms.Label
  $title.Font = $bold; $title.ForeColor = $blurple
  $title.SetBounds(22, 16, 516, 28)
  $f.Controls.Add($title)

  function New-Text([string]$text, [int]$y, [int]$h) {
    $l = New-Object System.Windows.Forms.Label
    $l.Text = $text; $l.AutoSize = $false; $l.SetBounds(22, $y, 516, $h)
    return $l
  }
  function New-Page { $p = New-Object System.Windows.Forms.Panel; $p.SetBounds(0, 50, 560, 360); $p.Visible = $false; $f.Controls.Add($p); return $p }
  function New-Button([string]$text, [int]$x, [int]$y, [int]$w) { $b = New-Object System.Windows.Forms.Button; $b.Text = $text; $b.SetBounds($x, $y, $w, 32); return $b }

  # --- page 0: intro
  $p0 = New-Page
  $p0.Controls.Add((New-Text ("Stream Tools reads your Discord channels, tells you when people join, and posts what you send from OBS through a Discord bot: a separate Discord account that you own. Creating one is free and takes about five minutes.`n`n" +
        "Messages it posts show the bot's name and picture, not yours (Discord doesn't allow programs to post as your own account).`n`n" +
        "You only make the bot once. Every PC that runs Stream Tools just needs its token, a long secret code you copy from Discord.") 0 170))
  $rbNew = New-Object System.Windows.Forms.RadioButton
  $rbNew.Text = "I don't have a bot yet: walk me through making one"; $rbNew.Checked = $true; $rbNew.SetBounds(22, 180, 516, 26)
  $rbHave = New-Object System.Windows.Forms.RadioButton
  $rbHave.Text = 'I already have a bot token'; $rbHave.SetBounds(22, 208, 516, 26)
  $p0.Controls.AddRange(@($rbNew, $rbHave))

  # --- page 1: create the application
  $p1 = New-Page
  $p1.Controls.Add((New-Text ("1.  Click the button below. Discord's Developer Portal opens in your web browser. Log in with the Discord account that owns your server.`n`n" +
        "2.  Click New Application (top right).`n`n" +
        "3.  Type the bot's name. Viewers see this name on everything it posts. Tick the agreement and click Create.`n`n" +
        "4.  Optional: upload a picture under App Icon, then click Save Changes.`n`n" +
        "Then come back here and click Next.") 0 230))
  $btnPortal1 = New-Button 'Open the Developer Portal' 22 240 220
  $btnPortal1.Add_Click({ Start-Process $script:DiscordPortal })
  $p1.Controls.Add($btnPortal1)

  # --- page 2: intents + token
  $p2 = New-Page
  $p2.Controls.Add((New-Text ("1.  In the menu on the left, click Bot.`n`n" +
        "2.  Scroll down to Privileged Gateway Intents. Switch on Server Members Intent (to see who joins) and Message Content Intent (to read messages). Click Save Changes.`n`n" +
        "3.  Scroll back up to Token. Click Reset Token, then Yes, do it! Discord may ask for your password or two-factor code.`n`n" +
        "4.  Click Copy. Keep the token secret: anyone who has it can control your bot. Don't paste it into chats or emails.`n`n" +
        "Then click Next and paste it.") 0 250))
  $btnPortal2 = New-Button 'Open the Developer Portal' 22 260 220
  $btnPortal2.Add_Click({ Start-Process $script:DiscordPortal })
  $p2.Controls.Add($btnPortal2)

  # --- page 3: paste and check the token
  $p3 = New-Page
  $p3.Controls.Add((New-Text 'Paste the bot token here, then click Check token.' 0 22))
  $txtToken = New-Object System.Windows.Forms.TextBox
  $txtToken.SetBounds(22, 26, 400, 26); $txtToken.UseSystemPasswordChar = $true
  $chkShow = New-Object System.Windows.Forms.CheckBox
  $chkShow.Text = 'Show'; $chkShow.SetBounds(430, 27, 70, 24)
  $chkShow.Add_CheckedChanged({ $txtToken.UseSystemPasswordChar = -not $chkShow.Checked })
  $btnCheck = New-Button 'Check token' 22 62 130
  $lblCheck = New-Text '' 104 150
  $p3.Controls.AddRange(@($txtToken, $chkShow, $btnCheck, $lblCheck))
  $p3.Controls.Add((New-Text 'Stream Tools keeps the token encrypted on this PC, readable only by your Windows account. It is never uploaded anywhere except to Discord itself.' 262 44))

  # --- page 4: invite
  $p4 = New-Page
  $lblInviteIntro = New-Text '' 0 186
  $p4.Controls.Add($lblInviteIntro)
  $btnInvite = New-Button 'Open the invite link' 22 192 180
  $btnGuilds = New-Button 'Check' 210 192 90
  $lblGuilds = New-Text '' 234 44
  $cmbGuild = New-Object System.Windows.Forms.ComboBox
  $cmbGuild.DropDownStyle = 'DropDownList'; $cmbGuild.SetBounds(22, 282, 330, 26); $cmbGuild.Visible = $false
  $p4.Controls.AddRange(@($btnInvite, $btnGuilds, $lblGuilds, $cmbGuild))

  $pages = @($p0, $p1, $p2, $p3, $p4)
  $titles = @('Discord bot', 'Step 1 of 4: Create the bot', 'Step 2 of 4: Switch on what it needs and copy the token', 'Step 3 of 4: Paste the token', 'Step 4 of 4: Add the bot to your server')

  $btnBack = New-Button 'Back' 22 422 90
  $btnNext = New-Button 'Next' 336 422 100
  $btnNext.BackColor = $blurple; $btnNext.ForeColor = [System.Drawing.Color]::White; $btnNext.FlatStyle = 'Flat'; $btnNext.FlatAppearance.BorderSize = 0
  $btnCancel = New-Button 'Cancel' 444 422 94
  $f.Controls.AddRange(@($btnBack, $btnNext, $btnCancel))
  $f.CancelButton = $btnCancel

  $state = @{ Page = 0; Checked = $null }

  $setGood = { param($lbl, $ok, $text) $lbl.ForeColor = $(if ($ok) { [System.Drawing.Color]::SeaGreen } else { [System.Drawing.Color]::Firebrick }); $lbl.Text = $text }

  $checkGuilds = {
    $f.UseWaitCursor = $true
    try {
      $guilds = @(Invoke-DiscordApi $result.Token '/users/@me/guilds')
      $result.Guilds = $guilds
      $cmbGuild.Items.Clear()
      if ($guilds.Count -eq 0) {
        & $setGood $lblGuilds $false 'The bot isn''t in a server yet. Open the invite link, pick your server, click Authorize, then click Check.'
        $cmbGuild.Visible = $false
      } elseif ($guilds.Count -eq 1) {
        $result.GuildId = [string]$guilds[0].id; $result.GuildName = [string]$guilds[0].name
        & $setGood $lblGuilds $true ("$($result.BotName) is in your server: $($result.GuildName). Click Finish.")
        $cmbGuild.Visible = $false
      } else {
        foreach ($g in $guilds) { [void]$cmbGuild.Items.Add([string]$g.name) }
        $cmbGuild.SelectedIndex = 0
        $cmbGuild.Visible = $true
        & $setGood $lblGuilds $true ("$($result.BotName) is in $($guilds.Count) servers. Pick the one for your show:")
      }
    } catch { & $setGood $lblGuilds $false "Couldn't ask Discord: $($_.Exception.Message)" }
    finally { $f.UseWaitCursor = $false; & $syncButtons }
  }

  $syncButtons = {
    $btnBack.Enabled = $state.Page -gt 0
    if ($state.Page -eq 4) { $btnNext.Text = 'Finish'; $btnNext.Enabled = ($result.Guilds.Count -gt 0) }
    elseif ($state.Page -eq 3) { $btnNext.Text = 'Next'; $btnNext.Enabled = [bool]($state.Checked -and $state.Checked.Ok -and $state.Checked.Members -and $state.Checked.Content) }
    else { $btnNext.Text = 'Next'; $btnNext.Enabled = $true }
  }

  $showPage = {
    param([int]$n)
    $state.Page = $n
    for ($i = 0; $i -lt $pages.Count; $i++) { $pages[$i].Visible = ($i -eq $n) }
    $title.Text = $titles[$n]
    if ($n -eq 3) { $txtToken.Focus() | Out-Null }
    if ($n -eq 4) {
      $lblInviteIntro.Text = "Now invite $($result.BotName) into your Discord server.`n`n" +
        "1.  Click Open the invite link. It opens in your web browser with the right permissions already ticked.`n`n" +
        "2.  Under Add to server, pick your server, click Continue, then Authorize. (You need the Manage Server permission there; the server owner has it.)`n`n" +
        "3.  Come back here and click Check."
      & $checkGuilds
    }
    & $syncButtons
  }

  $txtToken.Add_TextChanged({ $state.Checked = $null; $lblCheck.Text = ''; & $syncButtons })
  $btnCheck.Add_Click({
    $t = ConvertTo-CleanToken $txtToken.Text
    if (-not $t) { & $setGood $lblCheck $false "That doesn't look like a bot token. On the Bot page click Reset Token, then Copy, and paste it here (it's about 70 characters with two dots in it)."; $state.Checked = $null; & $syncButtons; return }
    $f.UseWaitCursor = $true; $btnCheck.Enabled = $false
    try { $c = Test-DiscordToken $t } finally { $f.UseWaitCursor = $false; $btnCheck.Enabled = $true }
    $state.Checked = $c
    if (-not $c.Ok) { & $setGood $lblCheck $false $c.Message }
    elseif (-not ($c.Members -and $c.Content)) {
      $missing = @(); if (-not $c.Members) { $missing += 'Server Members Intent' }; if (-not $c.Content) { $missing += 'Message Content Intent' }
      & $setGood $lblCheck $false ("The token works (bot: $($c.BotName)), but $($missing -join ' and ') $(if ($missing.Count -gt 1) { 'are' } else { 'is' }) still off. On the Bot page, switch $(if ($missing.Count -gt 1) { 'them' } else { 'it' }) on under Privileged Gateway Intents, click Save Changes, then click Check token again.")
    } else {
      $result.Token = $t; $result.BotName = $c.BotName; $result.AppId = $c.AppId
      & $setGood $lblCheck $true "The token works. Your bot is $($c.BotName), and both intents are on. Click Next."
    }
    & $syncButtons
  })
  $btnInvite.Add_Click({ Start-Process (Get-DiscordInviteUrl $result.AppId) })
  $btnGuilds.Add_Click({ & $checkGuilds })
  $cmbGuild.Add_SelectedIndexChanged({
    $g = $result.Guilds[$cmbGuild.SelectedIndex]
    if ($g) { $result.GuildId = [string]$g.id; $result.GuildName = [string]$g.name }
  })

  $btnBack.Add_Click({
    $to = if ($state.Page -eq 3 -and $rbHave.Checked) { 0 } else { $state.Page - 1 }
    & $showPage $to
  })
  $btnNext.Add_Click({
    switch ($state.Page) {
      0 { & $showPage $(if ($rbHave.Checked) { 3 } else { 1 }) }
      4 { $f.DialogResult = 'OK'; $f.Close() }
      default { & $showPage ($state.Page + 1) }
    }
  })

  & $showPage 0
  if ($previewDir) {
    # Sample text where the real window would show Discord's answers.
    $result.BotName = 'StreamAstromechDroid'
    $result.Guilds = @([pscustomobject]@{ id = '1'; name = 'Rise of the Podcast' })
    $checkGuilds = { & $setGood $lblGuilds $true 'StreamAstromechDroid is in your server: Rise of the Podcast. Click Finish.' }
    for ($i = 0; $i -lt $pages.Count; $i++) {
      & $showPage $i
      if ($i -eq 3) { & $setGood $lblCheck $true 'The token works. Your bot is StreamAstromechDroid, and both intents are on. Click Next.' }
      Save-FormPicture $f (Join-Path $previewDir "setup-discord-$i.png")
    }
    $f.Dispose()
    return $null
  }
  $dr = $f.ShowDialog($owner)
  $f.Dispose()
  if ($dr -ne 'OK' -or -not $result.Token) { return $null }
  return @{ Token = $result.Token; BotName = $result.BotName; GuildId = $result.GuildId; GuildName = $result.GuildName }
}

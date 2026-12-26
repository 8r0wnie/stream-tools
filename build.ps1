# Builds the copy-and-paste installer folder and the release zip:
#   dist\Stream Tools Setup\        (copy this folder to the streaming PC)
#   dist\Stream-Tools-Setup.zip     (attach to a GitHub release for auto-updates)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$pkg = Get-Content (Join-Path $root 'version.json') -Raw | ConvertFrom-Json
$out = Join-Path $root 'dist\Stream Tools Setup'
$files = Join-Path $out 'files'

if (Test-Path (Join-Path $root 'dist')) { Remove-Item (Join-Path $root 'dist') -Recurse -Force }
New-Item -ItemType Directory -Force $files | Out-Null

# Components: src + shared scripts
foreach ($c in 'chat-highlight', 'stream-rewards', 'discord') {
  $dest = Join-Path $files "app\$c"
  Copy-Item (Join-Path $root "$c\src") $dest -Recurse
  New-Item -ItemType Directory -Force (Join-Path $dest 'js\shared') | Out-Null
  Copy-Item (Join-Path $root 'shared\js\*') (Join-Path $dest 'js\shared') -Recurse
}
New-Item -ItemType Directory -Force (Join-Path $files 'engine') | Out-Null
Copy-Item (Join-Path $root 'stream-rewards\streamerbot\RewardsEngine.cs') (Join-Path $files 'engine')
Copy-Item (Join-Path $root 'discord\streamerbot\DiscordEngine.cs') (Join-Path $files 'engine')
Copy-Item (Join-Path $root 'installer\setup.ps1') $files
Copy-Item (Join-Path $root 'installer\lib') (Join-Path $files 'lib') -Recurse
Copy-Item (Join-Path $root 'version.json') $files

# Windows-friendly line endings for the files people open by hand
foreach ($f in @((Join-Path $root 'installer\Install Stream Tools.bat'), (Join-Path $root 'installer\How to install.txt'))) {
  $t = [IO.File]::ReadAllText($f) -replace "`r?`n", "`r`n"
  [IO.File]::WriteAllText((Join-Path $out (Split-Path $f -Leaf)), $t)
}

# Sanity: setup scripts and engines must stay ASCII. Windows PowerShell reads BOM-less files as ANSI,
# and one edit that way garbles a character for good (1.4.0 sent "Â·" to chat). Write special
# characters in the engines as escapes instead, e.g. "\u00B7".
foreach ($f in Get-ChildItem $files -Recurse -Include *.ps1, *.cs) {
  if ([IO.File]::ReadAllText($f.FullName) -match '[^\x00-\x7F]') { throw "Non-ASCII characters in $($f.Name): use \uXXXX escapes" }
}
$errs = $null
[void][System.Management.Automation.Language.Parser]::ParseFile((Join-Path $files 'setup.ps1'), [ref]$null, [ref]$errs)
if ($errs.Count) { throw "setup.ps1 has syntax errors: $($errs[0])" }

$zip = Join-Path $root "dist\$($pkg.asset)"
Compress-Archive -Path $out -DestinationPath $zip
Write-Host "Built Stream Tools $($pkg.version)"
Write-Host "  Folder: $out"
Write-Host "  Zip:    $zip"

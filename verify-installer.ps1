#Requires -Version 7.4
# The caller builds the installer or verifies the downloaded SHA-256 first.
param(
  [Parameter(Mandatory)][string]$Installer,
  [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:XINSINK_RUNNER -ne 'github-hosted' -or !$env:RUNNER_TEMP) {
  throw 'Installer lifecycle tests require a disposable GitHub-hosted Windows runner.'
}
$setup = (Get-Item -LiteralPath $Installer).FullName
if ([IO.Path]::GetExtension($setup) -ne '.exe') { throw 'Expected a Windows setup executable' }
$root = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\xinsink'
$exe = Join-Path $root 'xinsink.exe'
$uninstaller = Join-Path $root 'Uninstall xinsink.exe'
$projectIcon = Join-Path $root 'resources\xinsink-project.ico'
$iconHash = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $PSScriptRoot 'xinsink-project.ico')).Hash
$classRoot = 'HKEY_CURRENT_USER\Software\Classes'
$extension = "$classRoot\.oto"
$progId = 'xinsink.Project'
$choice = 'HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.oto\UserChoice'
$priorChoice = [string][Microsoft.Win32.Registry]::GetValue($choice, 'ProgId', '')
$priorDefault = [string][Microsoft.Win32.Registry]::GetValue($extension, '', '')
$machineDefault = [string][Microsoft.Win32.Registry]::GetValue('HKEY_LOCAL_MACHINE\Software\Classes\.oto', '', '')
$links = @(
  Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'xinsink.lnk'
  Join-Path ([Environment]::GetFolderPath('Programs')) 'xinsink.lnk'
)
$shell = New-Object -ComObject WScript.Shell
function Get-OtoHandlers {
  # OpenWithProgids values have type REG_NONE. Check value names, not data.
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Classes\.oto\OpenWithProgids')
  if ($null -ne $key) {
    try { $key.GetValueNames() } finally { $key.Dispose() }
  }
}
$priorHandlers = @(Get-OtoHandlers)
function Assert-OtoAssociation([bool]$Installed) {
  if ([string][Microsoft.Win32.Registry]::GetValue($choice, 'ProgId', '') -ne $priorChoice) {
    throw 'Setup changed the existing .oto UserChoice'
  }
  $expected = $priorDefault
  if ($Installed -and !$priorChoice -and !$priorDefault -and !$machineDefault) { $expected = $progId }
  if ([string][Microsoft.Win32.Registry]::GetValue($extension, '', '') -ne $expected) {
    throw 'Unexpected .oto default handler'
  }
  $handlers = @(Get-OtoHandlers)
  foreach ($name in $priorHandlers) {
    if ($handlers -notcontains $name) { throw 'Setup removed an existing .oto handler' }
  }
  if (($handlers -contains $progId) -ne $Installed) { throw 'Incorrect .oto Open With registration' }
  if (!$Installed) {
    if (Test-Path -LiteralPath "HKCU:\Software\Classes\$progId") { throw 'Uninstall left the project ProgID' }
    return
  }
  $class = "$classRoot\$progId"
  if ([Microsoft.Win32.Registry]::GetValue("$class\shell", '', '') -ne 'open' -or
      [Microsoft.Win32.Registry]::GetValue("$class\shell\open\command", '', '') -ne ('"' + $exe + '" "%1"')) {
    throw 'Incorrect or unquoted project launch command'
  }
  if ([Microsoft.Win32.Registry]::GetValue("$class\DefaultIcon", '', '') -ne ('"' + $projectIcon + '",0') -or
      (Get-FileHash -LiteralPath $projectIcon -Algorithm SHA256).Hash -ne $iconHash) {
    throw 'Installed project icon or DefaultIcon registration does not match this release'
  }
}
function Get-XinsinkRegistration {
  Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -match '^xinsink(\s|$)' }
}
function Invoke-XinsinkSetup([string]$Path) {
  # Wait for the NSIS child process too. Uninstallers relaunch from %TEMP%.
  $process = Start-Process -FilePath $Path -ArgumentList '/S','/currentuser' -WindowStyle Hidden -Wait -PassThru
  if ($process.ExitCode -ne 0) { throw "$Path exited with code $($process.ExitCode)" }
}
function Assert-XinsinkInstallation {
  Assert-OtoAssociation $true
  foreach ($file in $exe, $uninstaller) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing installed file: $file" }
  }
  $entries = @(Get-XinsinkRegistration)
  if ($entries.Count -ne 1 -or $entries[0].DisplayVersion -ne $Version -or
      $entries[0].UninstallString -ne ('"' + $uninstaller + '" /currentuser')) {
    throw 'Missing, duplicate or incorrect per-user Installed Apps registration'
  }
  foreach ($link in $links) {
    if (!(Test-Path -LiteralPath $link -PathType Leaf) -or $shell.CreateShortcut($link).TargetPath -ne $exe) {
      throw "Missing or incorrect shortcut: $link"
    }
  }
}

if (Get-XinsinkRegistration) { throw 'Expected a fresh profile without an existing xinsink installation' }
foreach ($path in @($root) + $links) {
  if (Test-Path -LiteralPath $path) { throw "Unexpected pre-existing installation path: $path" }
}
$testId = 'installer-' + [guid]::NewGuid().ToString('N')
$scratch = Join-Path $env:RUNNER_TEMP $testId
# Place an isolated project under the actual application data root. An
# uninstaller that wipes projects would also erase this profile.
$profileDir = Join-Path ([Environment]::GetFolderPath('ApplicationData')) "oto Studio\$testId"
New-Item -ItemType Directory -Path $scratch, "$profileDir\Updates-win-x64-v1" -Force | Out-Null
Set-Content -LiteralPath "$profileDir\Updates-win-x64-v1\preferences.json" -Value '{"autoCheck":false}' -Encoding utf8

Invoke-XinsinkSetup $setup
Assert-XinsinkInstallation
Write-Host "Installed v$Version with desktop and Start menu shortcuts"

# Launch the installed executable, with its bundled V8, on the fresh profile.
$log = Join-Path $scratch 'app.log'
$app = Start-Process -FilePath $exe -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardError $log -Environment @{
  OTO_TEST_DATA = $profileDir
  ELECTRON_ENABLE_LOGGING = '1'
}
try {
  $deadline = [DateTime]::UtcNow.AddSeconds(60)
  do {
    Start-Sleep -Milliseconds 500
    if ($app.HasExited) { throw "App exited with code $($app.ExitCode)" }
    $app.Refresh()
    $ready = $app.MainWindowTitle -eq 'Vocal Session — xinsink' -and $app.Responding
  } until ($ready -or [DateTime]::UtcNow -ge $deadline)
  if (!$ready) { throw 'Demo editor did not open in 60 seconds' }
  Start-Sleep -Milliseconds 800
  if ($app.HasExited -or !$app.CloseMainWindow() -or !$app.WaitForExit(15000) -or $app.ExitCode -ne 0) {
    throw 'Installed demo could not close cleanly'
  }
} catch {
  if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Tail 30 }
  throw
} finally {
  if (!$app.HasExited -and (!$app.CloseMainWindow() -or !$app.WaitForExit(10000))) {
    $app.Kill($true)
    $app.WaitForExit()
  }
}
# Installer refuses to proceed while any editor or renderer is still running.
$deadline = [DateTime]::UtcNow.AddSeconds(15)
while (Get-Process -Name xinsink -ErrorAction SilentlyContinue) {
  if ([DateTime]::UtcNow -ge $deadline) { throw 'A renderer remained open after the app closed' }
  Start-Sleep -Milliseconds 200
}
# A first launch must leave My Projects empty until the first edit.
$projects = Join-Path $profileDir 'Projects'
if (!(Test-Path -LiteralPath $projects -PathType Container)) { throw 'Missing test project store' }
if (Get-ChildItem -LiteralPath $projects -Filter '*.otosnap' -File) { throw 'Unexpected autosave of unedited demo' }
Write-Host 'Installed demo opened and closed without creating a project'

# Seed independent project and PCM data for the repair and uninstall checks.
$writer = Join-Path $scratch 'fixture.cjs'
@'
const fs = require('node:fs'), path = require('node:path'), v8 = require('node:v8');
const root = process.argv[2], pcm = Buffer.alloc(44100 * 4);
pcm.writeFloatLE(.125, 4410 * 4);
const mediaKey = require('node:crypto').createHash('sha256').update(pcm).digest('hex');
const project = {
  id:'installer-check', title:'Installer check', updated:Date.now(), format:'oto-studio', version:3, mediaVersion:1,
  sources:[{id:'source',sampleRate:44100,count:1,frames:44100,mediaKey}],
  tracks:[{id:'guide',name:'Guide',type:'inst',clips:[{id:'pulse',sourceId:'source',start:0,length:1}]}]
};
fs.mkdirSync(path.join(root,'ProjectAudio'), {recursive:true});
fs.writeFileSync(path.join(root,'ProjectAudio',mediaKey+'.pcm'),pcm,{flag:'wx'});
const file = path.join(root,'Projects',project.id+'.otosnap');
fs.writeFileSync(file,v8.serialize(project),{flag:'wx'});
if (v8.deserialize(fs.readFileSync(file)).sources[0].mediaKey !== mediaKey) throw Error('Fixture verification failed');
'@ | Set-Content -LiteralPath $writer -Encoding utf8
$paths = @($writer, $profileDir) | ForEach-Object { '"' + $_ + '"' }
$writerProcess = Start-Process -FilePath $exe -ArgumentList $paths -Environment @{ELECTRON_RUN_AS_NODE='1'} -WindowStyle Hidden -PassThru
if (!$writerProcess.WaitForExit(15000)) { $writerProcess.Kill($true); throw 'Fixture creation timed out' }
if ($writerProcess.ExitCode -ne 0) { throw 'Fixture creation failed' }
$snap = Get-Item -LiteralPath "$projects\installer-check.otosnap"
$audio = @(Get-ChildItem -LiteralPath "$profileDir\ProjectAudio" -Filter '*.pcm' -File)
if ($audio.Count -ne 1) { throw 'Expected a single PCM fixture' }
$saved = Get-FileHash -LiteralPath (@($snap.FullName) + $audio.FullName) -Algorithm SHA256

# Simulate a missing runtime file only in the fresh test installation.
$resource = Join-Path $root 'resources.pak'
$expected = (Get-FileHash -LiteralPath $resource).Hash
Move-Item -LiteralPath $resource -Destination (Join-Path $scratch 'resources.pak')
Move-Item -LiteralPath $projectIcon -Destination (Join-Path $scratch 'xinsink-project.ico')
Invoke-XinsinkSetup $setup
Assert-XinsinkInstallation
if ((Get-FileHash -LiteralPath $resource).Hash -ne $expected) { throw 'Setup did not restore the missing runtime file' }
Write-Host 'Reinstallation restored runtime and icon files, .oto handler and shortcuts'

# Invoke only the known uninstaller validated against the registry above.
Invoke-XinsinkSetup $uninstaller
Assert-OtoAssociation $false
if (Get-XinsinkRegistration) { throw 'Installed Apps registration remained after uninstall' }
foreach ($item in @($exe, $uninstaller, $projectIcon) + $links) {
  if (Test-Path -LiteralPath $item) { throw "Uninstall left behind: $item" }
}
foreach ($file in $saved) {
  if ((Get-FileHash -LiteralPath $file.Path).Hash -ne $file.Hash) { throw 'Setup or uninstall changed project data' }
}
Write-Host 'Uninstall removed the app, shortcuts and registration and preserved project data and PCM audio'

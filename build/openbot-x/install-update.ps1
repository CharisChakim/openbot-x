[CmdletBinding(PositionalBinding = $false)]
param(
    [Parameter(Mandatory)][ValidateRange(0, 2147483647)][int]$WaitPid,
    [Parameter(Mandatory)][string]$ExpectedDigest
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
$updates = Join-Path $programs 'OpenBot X Updates'
$live = Join-Path $programs 'OpenBot X'
$userData = Join-Path $env:APPDATA 'OpenBot X'
$backups = Join-Path $env:LOCALAPPDATA 'OpenBot X Backups'
$receipt = "$updates\started.json"
$id = (Get-Date -Format yyyyMMdd-HHmmss) + '-' + [guid]::NewGuid().ToString('N')
$incoming = "$live.incoming.$id"
$previous = "$live.rollback.$id"
$backup = "$backups\$id\profile"
$utf8 = [Text.UTF8Encoding]::new($false, $true)
$sha = [Security.Cryptography.SHA256]::Create()
$result = [ordered]@{
    stage = 'validate'
    target = $live
    version = $null
    backup = $null
    rollback = $null
    restored = $false
    ok = $false
}

function Assert-RegularPath([string]$Path) {
    if ([IO.File]::GetAttributes($Path) -band [IO.FileAttributes]::ReparsePoint) {
        throw 'linked-path'
    }
}

function Save-Result {
    $temp = "$updates\$id.tmp"
    $path = "$updates\result.json"
    $bytes = $utf8.GetBytes(($result | ConvertTo-Json -Compress))
    $file = [IO.File]::Open($temp, 'CreateNew', 'Write', 'None')
    try { $file.Write($bytes, 0, $bytes.Length) } finally { $file.Dispose() }
    if ([IO.File]::Exists($path)) {
        Assert-RegularPath $path
        [IO.File]::Replace($temp, $path, "$updates\$id.previous.json")
    } else {
        [IO.File]::Move($temp, $path)
    }
}

function Get-Sha256([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
    finally { $stream.Dispose() }
}

function Copy-VerifiedTree([string]$Source, [string]$Destination, $Manifest) {
    Assert-RegularPath $Source
    if ([IO.Directory]::Exists($Destination)) { throw 'existing-directory' }
    $root = "\\?\$Source"
    $pending = [Collections.Generic.Stack[string]]::new()
    $pending.Push($root)
    while ($pending.Count) {
        $folder = $pending.Pop()
        $copy = "\\?\$Destination" + $folder.Substring($root.Length)
        $null = [IO.Directory]::CreateDirectory($copy)
        Assert-RegularPath $copy
        foreach ($item in [IO.DirectoryInfo]::new($folder).GetFileSystemInfos()) {
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'linked-item' }
            if ($item -is [IO.DirectoryInfo]) {
                $pending.Push($item.FullName)
                continue
            }
            $file = "$copy\$($item.Name)"
            if ($null -ne $Manifest) {
                $name = $item.FullName.Substring($root.Length + 1).Replace('\', '/')
                if (!$Manifest.ContainsKey($name)) { throw 'unlisted-file' }
                $expected = $Manifest[$name]
                $null = $Manifest.Remove($name)
            } else {
                $expected = Get-Sha256 $item.FullName
            }
            [IO.File]::Copy($item.FullName, $file)
            if ((Get-Sha256 $file) -cne $expected) { throw 'copy-mismatch' }
        }
    }
    if ($null -ne $Manifest -and $Manifest.Count) { throw 'missing-files' }
}

function Assert-Product([string]$Folder, [string]$Version) {
    foreach ($path in @($Folder, "$Folder\OpenBot X.exe", "$Folder\resources", "$Folder\resources\app.asar")) {
        Assert-RegularPath $path
    }
    $info = [Diagnostics.FileVersionInfo]::GetVersionInfo("$Folder\OpenBot X.exe")
    $product = if ($Version -ceq '0.96.9-x.1') { 'OpenBot X' } else { 'Rakitron' }
    if ($info.ProductName -cne $product -or $info.FileVersion -cne $Version -or
        ![IO.File]::Exists("$Folder\resources\app.asar") -or [IO.File]::Exists("$Folder\resources\app-update.yml")) {
        throw 'wrong-product'
    }
}

function Wait-Closed([int]$Seconds) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while (Get-Process -Name 'OpenBot X' -ErrorAction SilentlyContinue) {
        if ($timer.Elapsed.TotalSeconds -ge $Seconds) { throw 'app-running' }
        Start-Sleep -Milliseconds 250
    }
}

foreach ($folder in @($env:LOCALAPPDATA, $env:APPDATA, $programs, $updates)) {
    Assert-RegularPath $folder
}
$lockPath = "$updates\install.lock"
if ([IO.File]::Exists($lockPath)) { Assert-RegularPath $lockPath }
$lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
$moved = $false
$installed = $false
$launched = $false
try {
    $ready = "$updates\ready.json"
    Assert-RegularPath $ready
    $bytes = [IO.File]::ReadAllBytes($ready)
    if ($ExpectedDigest -cnotmatch '\A[0-9a-f]{64}\z' -or
        [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant() -cne $ExpectedDigest) {
        throw 'manifest-digest'
    }
    $json = $utf8.GetString($bytes)
    if (!$json.TrimStart().StartsWith('{')) { throw 'invalid-manifest' }
    $plan = $json | ConvertFrom-Json
    $pattern = '\A[0-9]+\.[0-9]+\.[0-9]+-x\.[0-9]+\z'
    if (($plan.format -isnot [int] -and $plan.format -isnot [long]) -or $plan.format -ne 1 -or
        $plan.product -isnot [string] -or $plan.product -cne 'OpenBot X' -or
        $plan.from -isnot [string] -or $plan.from -cnotmatch $pattern -or
        $plan.version -isnot [string] -or $plan.version -cnotmatch $pattern -or
        [version]$plan.version.Replace('-x.', '.') -le [version]$plan.from.Replace('-x.', '.') -or
        $plan.source -isnot [string] -or $plan.source -cnotmatch '\A[0-9a-f]{40}\z' -or
        $plan.files -isnot [array]) { throw 'invalid-manifest' }
    $result.version = $plan.version
    $files = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
    foreach ($entry in $plan.files) {
        if ($entry.path -isnot [string] -or $entry.path -match '^/|//|/$|[\\:]|[. ](/|$)|(^|/)app-update\.yml$' -or
            $entry.sha256 -isnot [string] -or $entry.sha256 -cnotmatch '\A[0-9a-f]{64}\z') { throw 'invalid-file' }
        $files.Add($entry.path, $entry.sha256)
    }
    if (!$files.ContainsKey('OpenBot X.exe') -or !$files.ContainsKey('resources/app.asar')) { throw 'missing-product' }

    $result.stage = 'wait'
    if ($WaitPid) {
        $parent = Get-Process -Id $WaitPid -ErrorAction SilentlyContinue
        if ($parent -and !$parent.WaitForExit(90000)) { throw 'exit-timeout' }
    }
    Wait-Closed 30
    $result.stage = 'package'
    Assert-Product $live $plan.from
    Copy-VerifiedTree "$updates\package" $incoming $files
    Assert-Product $incoming $plan.version

    $result.stage = 'backup'
    Wait-Closed 0
    $null = [IO.Directory]::CreateDirectory($backups)
    Assert-RegularPath $backups
    Assert-RegularPath $userData
    Assert-RegularPath "$userData\openbot.db"
    Copy-VerifiedTree $userData $backup $null
    if (![IO.File]::Exists("$backup\openbot.db")) { throw 'missing-database' }
    $result.backup = $backup
    $result.rollback = $previous
    $result.stage = 'swap'
    Save-Result
    if ([IO.File]::Exists($receipt)) {
        Assert-RegularPath $receipt
        [IO.File]::Move($receipt, "$updates\$id.previous-start.json")
    }
    Assert-Product $live $plan.from
    Wait-Closed 0
    [IO.Directory]::Move($live, $previous)
    $moved = $true
    [IO.Directory]::Move($incoming, $live)
    $installed = $true

    $result.stage = 'launch'
    $start = [Diagnostics.ProcessStartInfo]::new("$live\OpenBot X.exe")
    $start.WorkingDirectory = $live
    $start.UseShellExecute = $false
    $start.EnvironmentVariables['OPENBOT_X_UPDATE_DIGEST'] = $ExpectedDigest
    $app = [Diagnostics.Process]::Start($start)
    $launched = $true
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while (!$app.HasExited -and $timer.Elapsed.TotalSeconds -lt 120) {
        if ([IO.File]::Exists($receipt)) {
            Assert-RegularPath $receipt
            $started = [IO.File]::ReadAllText($receipt) | ConvertFrom-Json
            if ($started.version -isnot [string] -or $started.version -cne $plan.version -or
                $started.digest -isnot [string] -or $started.digest -cne $ExpectedDigest) { throw 'wrong-receipt' }
            $result.stage = 'running'
            $result.ok = $true
            break
        }
        Start-Sleep -Milliseconds 250
    }
    if (!$result.ok) { throw 'startup-failed' }
} catch {
    if ($moved) {
        try {
            Wait-Closed 30
            if ($launched) {
                $restore = "$userData.restore.$id"
                Copy-VerifiedTree $backup $restore $null
                Wait-Closed 0
            }
            if ($installed) { [IO.Directory]::Move($live, $incoming) }
            if ($launched) {
                $result.failedProfile = "$userData.failed.$id"
                if ([IO.Directory]::Exists($userData)) {
                    Assert-RegularPath $userData
                    [IO.Directory]::Move($userData, $result.failedProfile)
                }
                [IO.Directory]::Move($restore, $userData)
            }
            [IO.Directory]::Move($previous, $live)
            $result.restored = $true
        } catch {
            $result.stage = 'recovery-required'
        }
    }
} finally {
    try { Save-Result } finally { $lock.Dispose(); $sha.Dispose() }
}
if (!$result.ok) { exit 1 }

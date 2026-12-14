$ErrorActionPreference = 'Stop'
$StudioRoot = Split-Path -Parent $PSScriptRoot
$StudioRecord = Join-Path $StudioRoot '.runtime/studio.json'
$BundledTools = Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies'

function Get-StudioPython {
    $python = Get-Command python.exe -ErrorAction SilentlyContinue
    if ($python -and $python.Source -notmatch '\\WindowsApps\\') {
        $valid = & $python.Source -c "import sys; print(sys.executable if sys.version_info[:2] in [(3,11),(3,12)] else '')"
        if ($LASTEXITCODE -eq 0 -and $valid) { return $valid }
    }
    $launcher = Get-Command py.exe -ErrorAction SilentlyContinue
    if ($launcher) {
        foreach ($version in @('-3.12','-3.11')) {
            $found = & $launcher.Source $version -c "import sys; print(sys.executable)" 2>$null
            if ($LASTEXITCODE -eq 0 -and $found) { return $found }
        }
    }
    $bundled = Join-Path $BundledTools 'python/python.exe'
    if (Test-Path -LiteralPath $bundled) { return $bundled }
    throw 'Install Python 3.11 or 3.12 with the Python launcher.'
}
function Get-StudioNode {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $bundled = Join-Path $BundledTools 'node/bin/node.exe'
    if (Test-Path -LiteralPath $bundled) { return $bundled }
    throw 'Install Node.js 22 LTS or newer.'
}
function Get-StudioOwned($record) {
    $item = Get-Process -Id $record.pid -ErrorAction SilentlyContinue
    if ($item -and $item.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.started) { return $item }
}
function Save-StudioProcess($process) {
    return [pscustomobject]@{pid=$process.Id;started=$process.StartTime.ToUniversalTime().Ticks.ToString()}
}
function Stop-StudioOwned($record) {
    $item = Get-StudioOwned $record
    if ($item) {
        # Windows venv launchers can have a Python child; terminate only this verified process tree.
        & taskkill.exe /PID $item.Id /T /F | Out-Null
        if ($LASTEXITCODE -and (Get-StudioOwned $record)) { throw 'Windows could not stop the recorded Studio process.' }
        if (-not $item.WaitForExit(10000)) { throw 'The recorded Studio process has not exited yet.' }
    }
}
function Test-StudioPort([int]$port) {
    $client = [Net.Sockets.TcpClient]::new()
    try { $client.Connect('127.0.0.1',$port); return $true } catch { return $false } finally { $client.Dispose() }
}


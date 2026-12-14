. (Join-Path $PSScriptRoot 'common.ps1')
$node = Get-StudioNode
$env:Path = (Split-Path -Parent $node) + ';' + $env:Path
$pnpm = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
$bundled = Join-Path $BundledTools 'bin/fallback/pnpm.cmd'
Push-Location (Join-Path $StudioRoot 'frontend')
try {
    if ($pnpm) { & $pnpm.Source install --frozen-lockfile }
    elseif (Test-Path -LiteralPath $bundled) { & $bundled install --frozen-lockfile }
    else {
        $npx = Get-Command npx.cmd -ErrorAction Stop
        & $npx.Source --yes pnpm@11.25.0 install --frozen-lockfile
    }
    if ($LASTEXITCODE) { throw 'Could not install Studio frontend dependencies.' }
} finally { Pop-Location }


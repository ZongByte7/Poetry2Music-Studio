. (Join-Path $PSScriptRoot 'common.ps1')
$python = Join-Path $StudioRoot '.venv/Scripts/python.exe'
if (-not (Test-Path -LiteralPath $python)) {
    & (Get-StudioPython) -m venv (Join-Path $StudioRoot '.venv')
    if ($LASTEXITCODE) { throw 'Could not create the Studio Python environment.' }
}
& $python -m pip install --disable-pip-version-check --no-cache-dir -r (Join-Path $StudioRoot 'backend/requirements-test.txt')
if ($LASTEXITCODE) { throw 'Could not install Studio dependencies.' }


param([switch]$Portable)
. (Join-Path $PSScriptRoot 'common.ps1')
$checkout = Join-Path $StudioRoot '.ace-step'
if (-not (Test-Path -LiteralPath (Join-Path $checkout 'acestep/api_server.py'))) {
    git clone --depth 1 --branch v0.1.8 --single-branch https://github.com/ACE-Music/ACE-Step-1.5.git $checkout
    if ($LASTEXITCODE) { throw 'Could not download the official ACE-Step v0.1.8 release.' }
}
$uv = Get-Command uv.exe -ErrorAction SilentlyContinue
$uvBin = if ($uv) { $uv.Source } else { Join-Path $StudioRoot '.venv/Scripts/uv.exe' }
if (-not (Test-Path -LiteralPath $uvBin)) {
    & (Join-Path $PSScriptRoot 'setup_backend.ps1')
    & (Join-Path $StudioRoot '.venv/Scripts/python.exe') -m pip install --no-cache-dir uv
    if ($LASTEXITCODE) { throw 'Could not install uv.' }
}
Push-Location $checkout
try {
    if ($Portable -or (Test-Path -LiteralPath (Join-Path $checkout 'python_embeded/python.exe'))) {
        $python = Join-Path $checkout 'python_embeded/python.exe'
        if (-not (Test-Path -LiteralPath $python)) {
            $archive = Join-Path $checkout 'runtime-download.7z'
            & curl.exe --fail --location --show-error --silent -C - -o $archive 'https://files.acemusic.ai/acemusic/win/ACE-Step-1.5.7z'
            if ($LASTEXITCODE) { throw 'Portable download interrupted. Re-run to resume.' }
            if ((Get-FileHash -LiteralPath $archive).Hash -ne '25402ADB2A852A8792D0B562AF7E9C7C5F84F35503542E0586FB6C033193E486') {
                throw 'The official portable archive has changed. Verify its release before installing.'
            }
            & tar.exe -xf $archive python_embeded
            if ($LASTEXITCODE) { throw 'Could not extract the official runtime.' }
            Remove-Item -LiteralPath $archive
        }
        & $uvBin pip install --python $python --no-cache --no-deps diffusers==0.37.1 torchao==0.16.0 pytorch-wavelets==1.3.0 pywavelets==1.9.0 setuptools==71.1.0
        if ($LASTEXITCODE) { throw 'Could not align portable runtime dependencies with v0.1.8.' }
    } else {
        & $uvBin sync --frozen --no-dev --no-cache --python (Get-StudioPython)
        if ($LASTEXITCODE) { throw 'Could not fetch the official GPU runtime. Use setup_ace_step.ps1 -Portable or consult docs/MODEL_SETUP.md.' }
    }
} finally { Pop-Location }
& (Join-Path $PSScriptRoot 'fetch_weights.ps1')


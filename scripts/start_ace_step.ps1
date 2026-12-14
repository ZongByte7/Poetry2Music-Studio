param([switch]$WithMusicLM,[switch]$Foreground)
. (Join-Path $PSScriptRoot 'common.ps1')
$checkout = Join-Path $StudioRoot '.ace-step'
$portable = Join-Path $checkout 'python_embeded/python.exe'
$python = if (Test-Path -LiteralPath $portable) { $portable } else { Join-Path $checkout '.venv/Scripts/python.exe' }
if (-not (Test-Path -LiteralPath $python)) { throw 'Run setup_ace_step.ps1 first.' }
$recordPath = Join-Path $StudioRoot '.runtime/ace.json'
if (Test-Path -LiteralPath $recordPath) {
    $previous = Get-Content -Raw -LiteralPath $recordPath | ConvertFrom-Json
    if (Get-StudioOwned $previous) {
        Write-Host 'Studio-managed ACE-Step is already starting or running at http://127.0.0.1:8001 . Stop it first to change its mode.'
        return
    }
}
if (Test-StudioPort 8001) { throw 'Port 8001 is already in use.' }
$env:ACESTEP_CONFIG_PATH='acestep-v15-turbo'
$env:ACESTEP_INIT_LLM=if ($WithMusicLM) { 'true' } else { 'false' }
$env:ACESTEP_LM_MODEL_PATH='acestep-5Hz-lm-0.6B'
$env:ACESTEP_LM_BACKEND='pt'
$env:ACESTEP_OFFLOAD_TO_CPU='true'
$env:ACESTEP_OFFLOAD_DIT_TO_CPU='true'
$env:ACESTEP_USE_FLASH_ATTENTION='false'
$env:ACESTEP_NO_INIT='false'
$env:ACESTEP_DOWNLOAD_SOURCE='modelscope'
$env:PYTHONUTF8='1'
$env:PYTHONIOENCODING='utf-8'
$env:PYTHONPATH=$checkout
$env:TOKENIZERS_PARALLELISM='false'
Push-Location $checkout
try {
    $entry = Join-Path $PSScriptRoot 'ace_studio_api.py'
    if ($Foreground) {
        Write-Host 'ACE-Step on port 8001. Press Ctrl+C to release its resources.'
        & $python $entry
        if ($LASTEXITCODE) { throw 'ACE-Step stopped with an error.' }
    } else {
        [void](New-Item -ItemType Directory -Force (Split-Path -Parent $recordPath))
        $process = Start-Process -FilePath $python -ArgumentList ('"' + $entry + '"') -WindowStyle Hidden -WorkingDirectory $checkout -PassThru
        Save-StudioProcess $process | ConvertTo-Json | Set-Content -LiteralPath $recordPath
        Write-Host 'ACE-Step starting at http://127.0.0.1:8001 . Use stop_ace_step.ps1 to release GPU memory.'
    }
} finally { Pop-Location }


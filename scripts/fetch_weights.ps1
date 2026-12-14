# v0.1.8 checks the bundled 1.7B checkpoint on disk even when its LM is disabled.
param([ValidateSet('acestep-v15-turbo','vae','Qwen3-Embedding-0.6B','acestep-5Hz-lm-1.7B')][string[]]$Component = @('acestep-v15-turbo','vae','Qwen3-Embedding-0.6B','acestep-5Hz-lm-1.7B'))
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$checkout = Join-Path $root '.ace-step'
if (-not (Test-Path -LiteralPath (Join-Path $checkout 'acestep/api_server.py'))) { throw 'Run setup_ace_step.ps1 first.' }
$destination = Join-Path $checkout 'checkpoints'
$revision = 'dd20ee00556360ae895e308efe9d11daf08fe9d2'
$repo = 'ACE-Step/Ace-Step1.5'
$entry = Invoke-RestMethod -Uri "https://www.modelscope.cn/api/v1/models/$repo/repo/files?Revision=$revision&Recursive=true" -TimeoutSec 30
$files = @($entry.Data.Files | Where-Object { $_.Type -eq 'blob' -and $_.Path -match '^([\w.-]+)/[\w.-]+$' -and $Matches[1] -in $Component })
foreach ($name in $Component) {
    if (-not ($files | Where-Object { $_.Path.StartsWith("$name/") -and $_.Path.EndsWith('.safetensors') })) { throw "The official manifest is missing the weights for $name." }
}
foreach ($file in $files) {
    if ($file.Sha256 -notmatch '^[a-fA-F0-9]{64}$') { throw 'A checksum is missing.' }
    $target = Join-Path $destination $file.Path
    if ((Test-Path -LiteralPath $target) -and (Get-FileHash -LiteralPath $target).Hash -eq $file.Sha256) { continue }
    [void](New-Item -ItemType Directory -Force (Split-Path -Parent $target))
    $partial = "$target.part"
    Write-Host "Downloading $($file.Path)"
    & curl.exe --fail --location --silent --show-error --retry 1 --connect-timeout 20 --speed-time 60 --speed-limit 1024 -C - -o $partial "https://www.modelscope.cn/models/$repo/resolve/$revision/$($file.Path)"
    if ($LASTEXITCODE -ne 0) { throw "Download interrupted for $($file.Path). Re-run to resume." }
    if ((Get-Item -LiteralPath $partial).Length -ne $file.Size -or (Get-FileHash -LiteralPath $partial).Hash -ne $file.Sha256) {
        Remove-Item -LiteralPath $partial
        throw "Incomplete file or checksum mismatch for $($file.Path)."
    }
    Move-Item -LiteralPath $partial -Destination $target -Force
}
Write-Host "Verified $($Component -join ', ')."


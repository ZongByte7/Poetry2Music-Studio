. (Join-Path $PSScriptRoot 'common.ps1')
$record = Join-Path $StudioRoot '.runtime/ace.json'
if (Test-Path -LiteralPath $record) {
    $saved = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
    if (Get-StudioOwned $saved) {
        Stop-StudioOwned $saved
        foreach ($attempt in 1..20) {
            if (-not (Test-StudioPort 8001)) { break }
            Start-Sleep -Milliseconds 200
        }
    }
    Remove-Item -LiteralPath $record
    Write-Host 'Studio-managed ACE-Step stopped.'
} else { Write-Host 'No background ACE-Step instance is registered with Studio.' }


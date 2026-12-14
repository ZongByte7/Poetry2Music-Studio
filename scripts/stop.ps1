. (Join-Path $PSScriptRoot 'common.ps1')
if (-not (Test-Path -LiteralPath $StudioRecord)) { Write-Host 'Studio is not running under this launcher.'; return }
$saved = Get-Content -Raw -LiteralPath $StudioRecord | ConvertFrom-Json
Stop-StudioOwned $saved.web
Stop-StudioOwned $saved.api
Remove-Item -LiteralPath $StudioRecord
Write-Host 'Studio stopped.'


param([switch]$NoBrowser,[int]$ApiPort=8000,[int]$WebPort=5173)
. (Join-Path $PSScriptRoot 'common.ps1')
if (Test-Path -LiteralPath $StudioRecord) {
    $saved = Get-Content -Raw -LiteralPath $StudioRecord | ConvertFrom-Json
    if ((Get-StudioOwned $saved.api) -and (Get-StudioOwned $saved.web)) {
        Write-Host $saved.url
        if (-not $NoBrowser) { Start-Process $saved.url }
        return
    }
    & (Join-Path $PSScriptRoot 'stop.ps1')
}
if ((Test-StudioPort $ApiPort) -or (Test-StudioPort $WebPort)) { throw 'A requested port is already in use. Choose free ports with -ApiPort and -WebPort.' }
$python = Join-Path $StudioRoot '.venv/Scripts/python.exe'
$vite = Join-Path $StudioRoot 'frontend/node_modules/vite/bin/vite.js'
if (-not (Test-Path -LiteralPath $python)) { & (Join-Path $PSScriptRoot 'setup_backend.ps1') }
else {
    & $python -c 'import fastapi, sqlalchemy, pydantic_settings, uvicorn, httpx'
    if ($LASTEXITCODE) { & (Join-Path $PSScriptRoot 'setup_backend.ps1') }
}
if (-not (Test-Path -LiteralPath $vite)) { & (Join-Path $PSScriptRoot 'setup_frontend.ps1') }
if (-not (Test-Path -LiteralPath (Join-Path $StudioRoot '.env'))) { Copy-Item -LiteralPath (Join-Path $StudioRoot '.env.example') -Destination (Join-Path $StudioRoot '.env') }
$node = Get-StudioNode
$env:STUDIO_API_PORT = "$ApiPort"
$url = "http://127.0.0.1:$WebPort"
[void](New-Item -ItemType Directory -Force (Split-Path -Parent $StudioRecord))
$started = @()
try {
    $server = Start-Process -FilePath $python -ArgumentList @('-m','uvicorn','app.main:create_app','--factory','--host','127.0.0.1','--port',$ApiPort,'--no-access-log') -WorkingDirectory (Join-Path $StudioRoot 'backend') -WindowStyle Hidden -PassThru
    $apiRecord = Save-StudioProcess $server
    $started += $apiRecord
    $web = Start-Process -FilePath $node -ArgumentList @('node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',$WebPort,'--strictPort') -WorkingDirectory (Join-Path $StudioRoot 'frontend') -WindowStyle Hidden -PassThru
    $webRecord = Save-StudioProcess $web
    $started += $webRecord
    $ready = $false
    foreach ($attempt in 1..60) {
        try {
            $status = Invoke-RestMethod "$url/api/health" -TimeoutSec 2
            if ($status.studio -eq 'Poetry2Music') { $ready=$true;break }
        } catch { Start-Sleep -Milliseconds 400 }
        if ($server.HasExited -or $web.HasExited) { break }
    }
    if (-not $ready) { throw 'The Studio did not start. Check the Python environment and frontend installation.' }
    @{api=$apiRecord;web=$webRecord;url=$url} | ConvertTo-Json | Set-Content -LiteralPath $StudioRecord
} catch {
    foreach ($record in $started) { Stop-StudioOwned $record }
    throw
}
$services = Invoke-RestMethod "$url/api/services" -TimeoutSec 8
Write-Host "Studio $url   Planner $($services.llm_mode)   Music $($services.ace_mode)   ACE-Step online $($services.ace_online)"
if (-not $NoBrowser) { Start-Process $url }


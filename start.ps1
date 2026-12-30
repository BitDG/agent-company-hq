param(
    [int]$Port = 4329
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Host "[OPC] Starting local read-only 2.5D Kairo Office monitor: http://127.0.0.1:$Port" -ForegroundColor Cyan

if ($env:AI_ENV_CMD -and (Test-Path $env:AI_ENV_CMD)) {
    & $env:AI_ENV_CMD exec --project $ProjectRoot -- python "$ProjectRoot\backend\server.py" --host 127.0.0.1 --port $Port
} else {
    python "$ProjectRoot\backend\server.py" --host 127.0.0.1 --port $Port
}

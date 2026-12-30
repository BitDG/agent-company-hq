param(
    [switch]$SkipWebBuild,
    [switch]$RunTests
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path

if ($env:AI_ENV_RUST_BIN -and (Test-Path $env:AI_ENV_RUST_BIN)) {
    $env:PATH = "$($env:AI_ENV_RUST_BIN);$env:PATH"
}

if (-not $SkipWebBuild) {
    Write-Host "[1/3] Building frontend assets (tsc --noEmit && vite build)..." -ForegroundColor Cyan
    if ($env:AI_ENV_CMD -and (Test-Path $env:AI_ENV_CMD)) {
        & $env:AI_ENV_CMD exec --project $ProjectRoot -- pnpm run build
    } else {
        pnpm run build
    }
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

if ($RunTests) {
    Write-Host "[2/3] Running Rust collector & desktop tests..." -ForegroundColor Cyan
    cargo test --manifest-path "$ProjectRoot\src-tauri\Cargo.toml"
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

Write-Host "[3/3] Building portable Rust (Tauri v2) single-file executable (Release: opc.exe)..." -ForegroundColor Cyan
cargo build --release --manifest-path "$ProjectRoot\src-tauri\Cargo.toml" --bin opc --bin hq-dump
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$exePath = Join-Path $ProjectRoot "src-tauri\target\release\opc.exe"
$sizeMb = [Math]::Round((Get-Item $exePath).Length / 1MB, 2)
Write-Host "[DONE] Portable desktop binary generated: $exePath ($sizeMb MB)" -ForegroundColor Green

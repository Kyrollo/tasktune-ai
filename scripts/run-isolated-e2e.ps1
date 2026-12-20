<#
.SYNOPSIS
  Runs Playwright E2E against an isolated local API + disposable SQL Server database + Vite preview.
  Never touches TaskTuneAIDatabase.
#>
param(
    [string]$SqlServer = "localhost\SQLEXPRESS",
    [int]$ApiPort = 5199,
    [int]$PreviewPort = 4173
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$dbName = "TaskTuneE2E_$([Guid]::NewGuid().ToString('N').Substring(0, 12))"
$setupScript = Join-Path $repoRoot "tasktune-backend\Script Database\setup_database.sql"
$migrationsDir = Join-Path $repoRoot "tasktune-backend\Script Database\Migrations"
$apiProject = Join-Path $repoRoot "tasktune-backend\TaskTuneAPI\TaskTune.API\TaskTune.API.csproj"
$frontendDir = Join-Path $repoRoot "tasktune-frontend"
$artifactDir = Join-Path $repoRoot "docs\engineering\artifacts"
$manifestPath = Join-Path $repoRoot "docs\engineering\candidate-source-manifest.json"
$playwrightReport = Join-Path $artifactDir "commercial-journeys.playwright.json"
$playwrightEvidence = Join-Path $artifactDir "commercial-journeys.evidence.json"

$apiProc = $null
$previewProc = $null

try {
    Write-Host "[1/5] Creating disposable E2E database '$dbName'..."
    $setupSql = (Get-Content -Raw $setupScript) -replace 'TaskTuneAIDatabase', $dbName
    $tempSetup = [System.IO.Path]::GetTempFileName() + ".sql"
    Set-Content -Path $tempSetup -Value $setupSql -Encoding UTF8
    sqlcmd -S $SqlServer -E -C -b -i $tempSetup | Out-Null
    Remove-Item $tempSetup -Force -ErrorAction SilentlyContinue
    if ($LASTEXITCODE -ne 0) { throw "Failed to initialize disposable E2E database." }

    $migrations = Get-ChildItem $migrationsDir -Filter "*.sql" | Sort-Object Name
    foreach ($m in $migrations) {
        sqlcmd -S $SqlServer -d $dbName -E -C -b -i $m.FullName | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Migration failed: $($m.Name)" }
    }

    Write-Host "[2/5] Starting isolated .NET API on http://127.0.0.1:$ApiPort ..."
    $env:ASPNETCORE_ENVIRONMENT = "Development"
    $env:ASPNETCORE_URLS = "http://127.0.0.1:$ApiPort"
    $env:ConnectionStrings__DefaultConnection = "Server=$SqlServer;Database=$dbName;Trusted_Connection=True;TrustServerCertificate=True;"
    $env:JwtSettings__SecretKey = "E2E_Synthetic_JWT_Key_Do_Not_Use_In_Prod_32Bytes_Minimum!"
    $env:JwtSettings__Issuer = "TaskTuneE2E"
    $env:JwtSettings__Audience = "TaskTuneE2EClients"
    $env:AISecrets__EncryptionKey = [Convert]::ToBase64String((1..32 | ForEach-Object { [byte]$_ }))
    $env:AgentServices__ServiceApiKey = "E2E_Synthetic_Agent_Key_32_Bytes_Minimum_Length"
    $env:RateLimits__AuthPermitLimit = "200"
    $env:Cors__AllowedOrigins__0 = "http://127.0.0.1:$PreviewPort"
    $env:Cors__AllowedOrigins__1 = "http://localhost:$PreviewPort"

    $apiProc = Start-Process -FilePath "dotnet" -ArgumentList "run --project `"$apiProject`" --configuration Release --no-launch-profile" -PassThru -WindowStyle Hidden

    $healthy = $false
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 750
        try {
            $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$ApiPort/api/health/live" -UseBasicParsing -TimeoutSec 2
            if ($resp.StatusCode -eq 200) { $healthy = $true; break }
        } catch { }
    }
    if (-not $healthy) { throw "Isolated E2E API failed to become healthy on port $ApiPort." }

    Write-Host "[3/5] Building & starting Vite preview on http://127.0.0.1:$PreviewPort ..."
    Push-Location $frontendDir
    $env:E2E_API_URL = "http://127.0.0.1:$ApiPort"
    $env:VITE_API_BASE_URL = "/api"
    $env:VITE_API_URL = "/api"
    npm.cmd run build | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }

    $previewProc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c npx vite preview --host 127.0.0.1 --port $PreviewPort" -WorkingDirectory $frontendDir -PassThru -WindowStyle Hidden
    Start-Sleep -Seconds 3

    Write-Host "[4/5] Running Playwright E2E suite..."
    $env:E2E_BASE_URL = "http://127.0.0.1:$PreviewPort"
    $env:E2E_API_URL = "http://127.0.0.1:$ApiPort"
    python (Join-Path $PSScriptRoot "generate-sboms.py") | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Could not fingerprint the E2E candidate." }
    $env:PLAYWRIGHT_JSON_OUTPUT_NAME = $playwrightReport
    npx playwright test --reporter=list,json
    if ($LASTEXITCODE -ne 0) { throw "Playwright E2E suite failed." }
    $manifest = Get-Content -Raw $manifestPath | ConvertFrom-Json
    $reportHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $playwrightReport).Hash.ToLowerInvariant()
    [ordered]@{
        artifact = [IO.Path]::GetFileName($playwrightReport)
        artifact_sha256 = $reportHash
        source_snapshot_sha256 = $manifest.source_snapshot_sha256
        source_file_count = $manifest.source_file_count
        test_command = "npx playwright test --reporter=list,json"
        database = $dbName
        environment = "local disposable SQL Server + synthetic tenant data; no external email"
        recorded_at_utc = [DateTime]::UtcNow.ToString("o")
    } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $playwrightEvidence -Encoding UTF8
}
finally {
    Pop-Location -ErrorAction SilentlyContinue
    Write-Host "[5/5] Cleaning up isolated servers & disposable database '$dbName'..."
    if ($previewProc -and -not $previewProc.HasExited) { Stop-Process -Id $previewProc.Id -Force -ErrorAction SilentlyContinue }
    if ($apiProc -and -not $apiProc.HasExited) { Stop-Process -Id $apiProc.Id -Force -ErrorAction SilentlyContinue }
    sqlcmd -S $SqlServer -E -C -Q "IF DB_ID(N'$dbName') IS NOT NULL BEGIN ALTER DATABASE [$dbName] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [$dbName]; END" 2>$null | Out-Null
}

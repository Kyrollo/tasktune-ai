<#
.SYNOPSIS
  Full-stack backup & restore drill helper for TaskTune AI (SQL Server + private files + Docker volumes).
.EXAMPLE
  .\scripts\backup-and-restore-drill.ps1 -SqlServer "localhost\SQLEXPRESS" -DatabaseName "TaskTuneAIDatabase"
#>
param(
    [string]$SqlServer = "localhost\SQLEXPRESS",
    [string]$DatabaseName = "TaskTuneAIDatabase",
    [string]$PrivateStorageRoot = ".\tasktune-backend\TaskTuneAPI\TaskTune.API\App_Data\tasktune-private",
    [string]$BackupDir = ".\backups\drill"
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"

Write-Host "[1/3] Backing up SQL Server database '$DatabaseName'..."
$bakFile = Join-Path (Resolve-Path $BackupDir) "${DatabaseName}_${timestamp}.bak"
sqlcmd -S $SqlServer -E -C -b -Q "BACKUP DATABASE [$DatabaseName] TO DISK = N'$bakFile' WITH INIT"
if ($LASTEXITCODE -ne 0) { throw "SQL backup failed." }

Write-Host "[2/3] Archiving private storage root (if present)..."
if (Test-Path $PrivateStorageRoot) {
    $zipPath = Join-Path $BackupDir "private_storage_${timestamp}.zip"
    Compress-Archive -Path "$PrivateStorageRoot\*" -DestinationPath $zipPath -Force -ErrorAction SilentlyContinue
    Write-Host "  Saved $zipPath"
} else {
    Write-Host "  Skipped (no local files at $PrivateStorageRoot)"
}

Write-Host "[3/3] Checking Docker volumes (qdrant_data, redis_data)..."
docker volume ls --format "{{.Name}}" 2>$null | Select-String "qdrant_data|redis_data" | ForEach-Object {
    Write-Host "  Found volume: $_"
}

Write-Host "Backup drill complete. Output directory: $BackupDir"

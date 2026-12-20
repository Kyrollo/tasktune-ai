<#
.SYNOPSIS
  Combined backup & restore drill helper for TaskTune AI (SQL Server + private files + Docker volumes).
  Supports -DisposableSelfTest to run safely against a uniquely named disposable database without touching TaskTuneAIDatabase.
.EXAMPLE
  .\scripts\backup-and-restore-drill.ps1 -SqlServer "localhost\SQLEXPRESS" -DisposableSelfTest
#>
param(
    [string]$SqlServer = "localhost\SQLEXPRESS",
    [string]$DatabaseName = "",
    [switch]$DisposableSelfTest,
    [switch]$VerifyRestore,
    [string]$PrivateStorageRoot = ".\tasktune-backend\TaskTuneAPI\TaskTune.API\App_Data\tasktune-private",
    [string]$QdrantUrl = "",
    [string]$QdrantApiKey = "",
    [string]$QdrantCollection = "tasktune_knowledge",
    [string]$BackupDir = ".\backups\drill"
)

$ErrorActionPreference = "Stop"

if ($DisposableSelfTest) {
    $DatabaseName = "TaskTuneDrill_$([Guid]::NewGuid().ToString('N').Substring(0, 12))"
    $VerifyRestore = $true
} elseif ([string]::IsNullOrWhiteSpace($DatabaseName)) {
    throw "Specify -DatabaseName <name> or -DisposableSelfTest. Refusing to default to a live database."
}

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$resolvedBackupDir = (Resolve-Path $BackupDir).Path
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$sqlBackupDir = $resolvedBackupDir
if ($DisposableSelfTest) {
    $defaultSqlBak = (sqlcmd -S $SqlServer -E -C -b -h -1 -W -Q "SET NOCOUNT ON; SELECT CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS NVARCHAR(4000))" | Where-Object { $_ -and $_.Trim() -ne "" } | Select-Object -First 1)
    if ($defaultSqlBak -and (Test-Path $defaultSqlBak.Trim())) {
        $sqlBackupDir = $defaultSqlBak.Trim()
    }
}
$bakFile = Join-Path $sqlBackupDir "${DatabaseName}_${timestamp}.bak"
$restoreDb = "${DatabaseName}_RestoreVerify"
$sw = [System.Diagnostics.Stopwatch]::StartNew()

try {
    if ($DisposableSelfTest) {
        Write-Host "[0/4] Creating disposable database '$DatabaseName' with synthetic canary table..."
        sqlcmd -S $SqlServer -E -C -b -Q "CREATE DATABASE [$DatabaseName];"
        if ($LASTEXITCODE -ne 0) { throw "Failed to create disposable drill database." }
        sqlcmd -S $SqlServer -E -C -b -Q "ALTER DATABASE [$DatabaseName] SET RECOVERY SIMPLE; CREATE TABLE [$DatabaseName].dbo.DrillCanary (Id INT IDENTITY(1,1) PRIMARY KEY, Marker NVARCHAR(64) NOT NULL); INSERT INTO [$DatabaseName].dbo.DrillCanary (Marker) VALUES (N'drill-ok-$timestamp');"
        if ($LASTEXITCODE -ne 0) { throw "Failed to seed disposable drill database." }
    }

    Write-Host "[1/4] Backing up SQL Server database '$DatabaseName' WITH CHECKSUM..."
    sqlcmd -S $SqlServer -E -C -b -Q "BACKUP DATABASE [$DatabaseName] TO DISK = N'$bakFile' WITH INIT, CHECKSUM"
    if ($LASTEXITCODE -ne 0) { throw "SQL backup failed." }

    Write-Host "[2/4] Verifying backup checksum (RESTORE VERIFYONLY)..."
    sqlcmd -S $SqlServer -E -C -b -Q "RESTORE VERIFYONLY FROM DISK = N'$bakFile' WITH CHECKSUM"
    if ($LASTEXITCODE -ne 0) { throw "RESTORE VERIFYONLY failed." }
    $bakHash = (Get-FileHash -Path $bakFile -Algorithm SHA256).Hash
    Write-Host "  Backup SHA-256: $bakHash"

    if ($VerifyRestore) {
        Write-Host "[3/4] Restoring backup into isolated verification database '$restoreDb'..."
        $fileList = sqlcmd -S $SqlServer -E -C -b -s "," -W -Q "RESTORE FILELISTONLY FROM DISK = N'$bakFile'" | Select-Object -Skip 2
        $dataDir = sqlcmd -S $SqlServer -E -C -b -h -1 -W -Q "SET NOCOUNT ON; SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(4000))"
        $dataDir = ($dataDir | Where-Object { $_ -and $_.Trim() -ne "" } | Select-Object -First 1).Trim()
        $moveClauses = @()
        $idx = 0
        foreach ($line in $fileList) {
            if ([string]::IsNullOrWhiteSpace($line) -or $line -match "rows affected") { continue }
            $cols = $line.Split(',')
            if ($cols.Count -lt 3) { continue }
            $logical = $cols[0].Trim()
            $type = $cols[2].Trim()
            $ext = if ($type -eq "L") { "ldf" } else { "mdf" }
            $target = Join-Path $dataDir "${restoreDb}_${idx}.${ext}"
            $moveClauses += "MOVE N'$logical' TO N'$target'"
            $idx++
        }
        $moveSql = $moveClauses -join ", "
        sqlcmd -S $SqlServer -E -C -b -Q "RESTORE DATABASE [$restoreDb] FROM DISK = N'$bakFile' WITH $moveSql, REPLACE, CHECKSUM"
        if ($LASTEXITCODE -ne 0) { throw "RESTORE DATABASE verification failed." }

        if ($DisposableSelfTest) {
            $marker = (sqlcmd -S $SqlServer -E -C -b -h -1 -W -Q "SET NOCOUNT ON; SELECT Marker FROM [$restoreDb].dbo.DrillCanary" | Where-Object { $_ -and $_.Trim() -ne "" } | Select-Object -First 1).Trim()
            if ($marker -ne "drill-ok-$timestamp") { throw "Canary verification mismatch: $marker" }
            Write-Host "  Restored canary verified: $marker"
        }
    }

    Write-Host "[4/4] Archiving private storage root, Qdrant snapshot (if configured) & checking Docker volumes..."
    if (-not [string]::IsNullOrWhiteSpace($QdrantUrl)) {
        $headers = @{}
        if (-not [string]::IsNullOrWhiteSpace($QdrantApiKey)) { $headers["api-key"] = $QdrantApiKey }
        $snapUri = "$($QdrantUrl.TrimEnd('/'))/collections/$QdrantCollection/snapshots"
        $snapResp = Invoke-RestMethod -Method Post -Uri $snapUri -Headers $headers -TimeoutSec 30
        $snapName = $snapResp.result.name
        if ($snapName) {
            $snapOut = Join-Path $resolvedBackupDir "qdrant_${QdrantCollection}_${timestamp}.snapshot"
            Invoke-WebRequest -Method Get -Uri "$snapUri/$snapName" -Headers $headers -OutFile $snapOut -TimeoutSec 60 | Out-Null
            $snapHash = (Get-FileHash -Path $snapOut -Algorithm SHA256).Hash
            Write-Host "  Saved Qdrant snapshot $snapOut (SHA-256: $snapHash)"
        }
    }
    if (Test-Path $PrivateStorageRoot) {
        $zipPath = Join-Path $resolvedBackupDir "private_storage_${timestamp}.zip"
        Compress-Archive -Path "$PrivateStorageRoot\*" -DestinationPath $zipPath -Force -ErrorAction SilentlyContinue
        if (Test-Path $zipPath) {
            $zipHash = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash
            Write-Host "  Saved $zipPath (SHA-256: $zipHash)"
        }
    } else {
        Write-Host "  Private storage: no local files at $PrivateStorageRoot"
    }

    try {
        $prevPref = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        $vols = docker volume ls --format "{{.Name}}" 2>$null
        if ($LASTEXITCODE -eq 0 -and $vols) {
            $vols | Select-String "qdrant_data|redis_data" | ForEach-Object {
                Write-Host "  Found Docker volume: $_"
            }
        } else {
            Write-Host "  Docker daemon unavailable locally; skipped container volume check."
        }
        $ErrorActionPreference = $prevPref
    } catch {
        Write-Host "  Docker daemon unavailable locally; skipped container volume check."
    }
    $sw.Stop()
    Write-Host "Backup/restore drill complete in $($sw.ElapsedMilliseconds) ms. Output: $resolvedBackupDir"
}
finally {
    if ($DisposableSelfTest) {
        sqlcmd -S $SqlServer -E -C -Q "IF DB_ID(N'$DatabaseName') IS NOT NULL BEGIN ALTER DATABASE [$DatabaseName] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [$DatabaseName]; END" 2>$null | Out-Null
        sqlcmd -S $SqlServer -E -C -Q "IF DB_ID(N'$restoreDb') IS NOT NULL BEGIN ALTER DATABASE [$restoreDb] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [$restoreDb]; END" 2>$null | Out-Null
        if (Test-Path $bakFile) { Remove-Item $bakFile -Force -ErrorAction SilentlyContinue }
    }
}

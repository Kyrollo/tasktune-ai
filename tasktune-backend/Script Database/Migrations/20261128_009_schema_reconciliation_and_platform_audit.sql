-- Migration 009: Reconcile live SQL Server schema with EF Core models & add PlatformAuditLogs
-- Safe, idempotent, zero data loss.

IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SchemaMigrations
    (
        MigrationName NVARCHAR(260) NOT NULL CONSTRAINT PK_SchemaMigrations PRIMARY KEY,
        Sha256Hex     CHAR(64)      NOT NULL,
        AppliedAt     DATETIME2(3)  NOT NULL CONSTRAINT DF_SchemaMigrations_AppliedAt DEFAULT SYSUTCDATETIME()
    );
END
GO

-- 1. Reconcile Bugs.ResolvedAt
IF COL_LENGTH(N'dbo.Bugs', N'ResolvedAt') IS NULL
BEGIN
    ALTER TABLE dbo.Bugs ADD ResolvedAt DATETIME2(7) NULL;
END
GO

-- 2. Reconcile TaskAttachments.FileSize -> BIGINT NOT NULL
IF EXISTS (
    SELECT 1
    FROM sys.columns c
    JOIN sys.types t ON c.user_type_id = t.user_type_id
    WHERE c.object_id = OBJECT_ID(N'dbo.TaskAttachments')
      AND c.name = N'FileSize'
      AND (c.is_nullable = 1 OR t.name <> N'bigint')
)
BEGIN
    UPDATE dbo.TaskAttachments SET FileSize = 0 WHERE FileSize IS NULL;
    ALTER TABLE dbo.TaskAttachments ALTER COLUMN FileSize BIGINT NOT NULL;
END
GO

IF OBJECT_ID(N'dbo.DF_TaskAttachments_FileSize', N'D') IS NULL
BEGIN
    ALTER TABLE dbo.TaskAttachments ADD CONSTRAINT DF_TaskAttachments_FileSize DEFAULT (0) FOR FileSize;
END
GO

-- 3. Ensure Positions.DepartmentId is nullable to allow company-wide leadership positions
IF EXISTS (
    SELECT 1
    FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.Positions')
      AND name = N'DepartmentId'
      AND is_nullable = 0
)
BEGIN
    ALTER TABLE dbo.Positions ALTER COLUMN DepartmentId INT NULL;
END
GO

-- 3b. Reconcile baseline org/task/report columns if migrating from raw setup_database.sql
IF COL_LENGTH(N'dbo.Departments', N'ParentDepartmentId') IS NULL
    ALTER TABLE dbo.Departments ADD ParentDepartmentId INT NULL;
IF COL_LENGTH(N'dbo.Positions', N'HierarchyLevel') IS NULL
    ALTER TABLE dbo.Positions ADD HierarchyLevel INT NOT NULL CONSTRAINT DF_Positions_HierarchyLevel DEFAULT (1);
IF COL_LENGTH(N'dbo.Positions', N'Responsibilities') IS NULL
    ALTER TABLE dbo.Positions ADD Responsibilities NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.Positions', N'ReportsToPositionId') IS NULL
    ALTER TABLE dbo.Positions ADD ReportsToPositionId INT NULL;
IF COL_LENGTH(N'dbo.Tasks', N'DefinitionOfDone') IS NULL
    ALTER TABLE dbo.Tasks ADD DefinitionOfDone NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.Reports', N'MetadataJson') IS NULL
    ALTER TABLE dbo.Reports ADD MetadataJson NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.Reports', N'ReportPeriodStart') IS NULL
    ALTER TABLE dbo.Reports ADD ReportPeriodStart DATE NOT NULL CONSTRAINT DF_Reports_ReportPeriodStart DEFAULT (CONVERT(DATE, GETUTCDATE()));
IF COL_LENGTH(N'dbo.Reports', N'ReportPeriodEnd') IS NULL
    ALTER TABLE dbo.Reports ADD ReportPeriodEnd DATE NOT NULL CONSTRAINT DF_Reports_ReportPeriodEnd DEFAULT (CONVERT(DATE, GETUTCDATE()));
IF COL_LENGTH(N'dbo.Reports', N'GeneratedAt') IS NULL
    ALTER TABLE dbo.Reports ADD GeneratedAt DATETIME2(7) NOT NULL CONSTRAINT DF_Reports_GeneratedAt DEFAULT (GETUTCDATE());
GO

-- 4. Reconcile Evaluations scores from INT to DECIMAL(5, 2) while preserving check constraints
IF EXISTS (
    SELECT 1
    FROM sys.columns c
    JOIN sys.types t ON c.user_type_id = t.user_type_id
    WHERE c.object_id = OBJECT_ID(N'dbo.Evaluations')
      AND c.name IN (N'OverallScore', N'QualityScore', N'TimelinessScore', N'CollaborationScore')
      AND t.name <> N'decimal'
)
BEGIN
    IF OBJECT_ID(N'dbo.CK_Evaluations_Overall', N'C') IS NOT NULL
        ALTER TABLE dbo.Evaluations DROP CONSTRAINT CK_Evaluations_Overall;
    IF OBJECT_ID(N'dbo.CK_Evaluations_Quality', N'C') IS NOT NULL
        ALTER TABLE dbo.Evaluations DROP CONSTRAINT CK_Evaluations_Quality;
    IF OBJECT_ID(N'dbo.CK_Evaluations_Timeliness', N'C') IS NOT NULL
        ALTER TABLE dbo.Evaluations DROP CONSTRAINT CK_Evaluations_Timeliness;
    IF OBJECT_ID(N'dbo.CK_Evaluations_Collaboration', N'C') IS NOT NULL
        ALTER TABLE dbo.Evaluations DROP CONSTRAINT CK_Evaluations_Collaboration;

    ALTER TABLE dbo.Evaluations ALTER COLUMN OverallScore DECIMAL(5, 2) NOT NULL;
    ALTER TABLE dbo.Evaluations ALTER COLUMN QualityScore DECIMAL(5, 2) NULL;
    ALTER TABLE dbo.Evaluations ALTER COLUMN TimelinessScore DECIMAL(5, 2) NULL;
    ALTER TABLE dbo.Evaluations ALTER COLUMN CollaborationScore DECIMAL(5, 2) NULL;
END
GO

IF OBJECT_ID(N'dbo.CK_Evaluations_Overall', N'C') IS NULL
    ALTER TABLE dbo.Evaluations ADD CONSTRAINT CK_Evaluations_Overall CHECK (OverallScore >= 0 AND OverallScore <= 100);
IF OBJECT_ID(N'dbo.CK_Evaluations_Quality', N'C') IS NULL
    ALTER TABLE dbo.Evaluations ADD CONSTRAINT CK_Evaluations_Quality CHECK (QualityScore IS NULL OR (QualityScore >= 0 AND QualityScore <= 100));
IF OBJECT_ID(N'dbo.CK_Evaluations_Timeliness', N'C') IS NULL
    ALTER TABLE dbo.Evaluations ADD CONSTRAINT CK_Evaluations_Timeliness CHECK (TimelinessScore IS NULL OR (TimelinessScore >= 0 AND TimelinessScore <= 100));
IF OBJECT_ID(N'dbo.CK_Evaluations_Collaboration', N'C') IS NULL
    ALTER TABLE dbo.Evaluations ADD CONSTRAINT CK_Evaluations_Collaboration CHECK (CollaborationScore IS NULL OR (CollaborationScore >= 0 AND CollaborationScore <= 100));
GO

-- 5. Platform operator audit ledger
IF OBJECT_ID(N'dbo.PlatformAuditLogs', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PlatformAuditLogs
    (
        AuditId         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformAuditLogs PRIMARY KEY,
        ActorUserId     INT                  NOT NULL,
        TargetCompanyId INT                  NULL,
        Action          NVARCHAR(100)        NOT NULL,
        TargetType      NVARCHAR(64)         NOT NULL,
        TargetId        NVARCHAR(100)        NULL,
        Reason          NVARCHAR(1000)       NULL,
        MetadataJson    NVARCHAR(MAX)        NULL,
        IpAddress       NVARCHAR(45)         NULL,
        CreatedAt       DATETIME2(3)         NOT NULL CONSTRAINT DF_PlatformAuditLogs_CreatedAt DEFAULT SYSUTCDATETIME()
    );
    CREATE INDEX IX_PlatformAuditLogs_Company_CreatedAt ON dbo.PlatformAuditLogs(TargetCompanyId, CreatedAt DESC);
    CREATE INDEX IX_PlatformAuditLogs_CreatedAt ON dbo.PlatformAuditLogs(CreatedAt DESC);
END
GO

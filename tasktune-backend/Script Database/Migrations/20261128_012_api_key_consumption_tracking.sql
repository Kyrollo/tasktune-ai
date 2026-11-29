-- Migration 012: Per-API-Key Consumption Tracking on AiProviderCostLedger
-- Safe, idempotent, zero data loss.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH(N'dbo.AiProviderCostLedger', N'ApiKeyId') IS NULL
BEGIN
    ALTER TABLE dbo.AiProviderCostLedger
        ADD ApiKeyId NVARCHAR(64) NULL;
END
GO

IF COL_LENGTH(N'dbo.AiProviderCostLedger', N'ApiKeyLabel') IS NULL
BEGIN
    ALTER TABLE dbo.AiProviderCostLedger
        ADD ApiKeyLabel NVARCHAR(120) NULL;
END
GO

IF COL_LENGTH(N'dbo.AiProviderCostLedger', N'ApiKeyMasked') IS NULL
BEGIN
    ALTER TABLE dbo.AiProviderCostLedger
        ADD ApiKeyMasked NVARCHAR(40) NULL;
END
GO

IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'IX_AiProviderCostLedger_Company_ApiKeyId'
      AND object_id = OBJECT_ID(N'dbo.AiProviderCostLedger')
)
BEGIN
    CREATE INDEX IX_AiProviderCostLedger_Company_ApiKeyId
        ON dbo.AiProviderCostLedger (CompanyId, ApiKeyId, CreatedAt DESC);
END
GO

IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.SchemaMigrations WHERE MigrationName = N'20261128_012_api_key_consumption_tracking.sql')
    BEGIN
        INSERT INTO dbo.SchemaMigrations (MigrationName, Sha256Hex, AppliedAt)
        VALUES (
            N'20261128_012_api_key_consumption_tracking.sql',
            CONVERT(CHAR(64), HASHBYTES('SHA2_256', N'20261128_012_api_key_consumption_tracking.sql'), 2),
            SYSUTCDATETIME()
        );
    END
END
GO

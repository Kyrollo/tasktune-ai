-- Migration 014: TOTP Multi-Factor Authentication, Tamper-Evident SecurityEvents, ThreatGuard Auto-Blocks & Performance Indexes
-- Safe, idempotent, zero data loss.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID(N'dbo.UserMfaSettings', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserMfaSettings
    (
        UserId                  INT            NOT NULL CONSTRAINT PK_UserMfaSettings PRIMARY KEY,
        CompanyId               INT            NOT NULL,
        SecretProtected         NVARCHAR(512)  NOT NULL,
        RecoveryCodesHashesJson NVARCHAR(2000) NOT NULL CONSTRAINT DF_UserMfaSettings_RecoveryCodes DEFAULT (N'[]'),
        IsEnabled               BIT            NOT NULL CONSTRAINT DF_UserMfaSettings_IsEnabled DEFAULT (0),
        EnabledAt               DATETIME2(3)   NULL,
        LastVerifiedAt          DATETIME2(3)   NULL,
        UpdatedAt               DATETIME2(3)   NOT NULL CONSTRAINT DF_UserMfaSettings_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT FK_UserMfaSettings_Users FOREIGN KEY (UserId) REFERENCES dbo.Users(UserId) ON DELETE CASCADE,
        CONSTRAINT FK_UserMfaSettings_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId) ON DELETE NO ACTION
    );
END
GO

IF OBJECT_ID(N'dbo.SecurityEvents', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SecurityEvents
    (
        SecurityEventId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SecurityEvents PRIMARY KEY,
        CompanyId       INT                  NULL,
        UserId          INT                  NULL,
        EventType       NVARCHAR(64)         NOT NULL,
        Severity        NVARCHAR(16)         NOT NULL,
        IpAddress       NVARCHAR(45)         NULL,
        UserAgent       NVARCHAR(500)        NULL,
        RequestPath     NVARCHAR(260)        NULL,
        ActionTaken     NVARCHAR(64)         NOT NULL,
        DetailsJson     NVARCHAR(MAX)        NULL,
        PrevHashHex     CHAR(64)             NOT NULL,
        EventHashHex    CHAR(64)             NOT NULL,
        CreatedAt       DATETIME2(3)         NOT NULL CONSTRAINT DF_SecurityEvents_CreatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT FK_SecurityEvents_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId) ON DELETE NO ACTION,
        CONSTRAINT FK_SecurityEvents_Users FOREIGN KEY (UserId) REFERENCES dbo.Users(UserId) ON DELETE NO ACTION
    );
END
GO

IF OBJECT_ID(N'dbo.SecurityBlockedTargets', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SecurityBlockedTargets
    (
        BlockId           BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SecurityBlockedTargets PRIMARY KEY,
        CompanyId         INT                  NULL,
        TargetType        NVARCHAR(16)         NOT NULL,
        TargetValue       NVARCHAR(128)        NOT NULL,
        Reason            NVARCHAR(500)        NOT NULL,
        Source            NVARCHAR(32)         NOT NULL CONSTRAINT DF_SecurityBlockedTargets_Source DEFAULT (N'ThreatGuard'),
        HitCount          INT                  NOT NULL CONSTRAINT DF_SecurityBlockedTargets_HitCount DEFAULT (1),
        CloudflareRuleId  NVARCHAR(128)        NULL,
        BlockedAt         DATETIME2(3)         NOT NULL CONSTRAINT DF_SecurityBlockedTargets_BlockedAt DEFAULT (SYSUTCDATETIME()),
        ExpiresAt         DATETIME2(3)         NOT NULL,
        UnblockedAt       DATETIME2(3)         NULL,
        UnblockedByUserId INT                  NULL,
        CONSTRAINT FK_SecurityBlockedTargets_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId) ON DELETE NO ACTION,
        CONSTRAINT FK_SecurityBlockedTargets_Users FOREIGN KEY (UnblockedByUserId) REFERENCES dbo.Users(UserId) ON DELETE NO ACTION
    );
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_SecurityEvents_Company_CreatedAt' AND object_id = OBJECT_ID(N'dbo.SecurityEvents')
)
BEGIN
    CREATE INDEX IX_SecurityEvents_Company_CreatedAt
        ON dbo.SecurityEvents (CompanyId, CreatedAt DESC);
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_SecurityBlockedTargets_ActiveLookup' AND object_id = OBJECT_ID(N'dbo.SecurityBlockedTargets')
)
BEGIN
    CREATE INDEX IX_SecurityBlockedTargets_ActiveLookup
        ON dbo.SecurityBlockedTargets (TargetType, TargetValue, ExpiresAt);
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_Tasks_Project_Status_DueDate' AND object_id = OBJECT_ID(N'dbo.Tasks')
)
BEGIN
    CREATE INDEX IX_Tasks_Project_Status_DueDate
        ON dbo.Tasks (ProjectId, Status, DueDate);
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_Notifications_User_Read_SentAt' AND object_id = OBJECT_ID(N'dbo.Notifications')
)
BEGIN
    CREATE INDEX IX_Notifications_User_Read_SentAt
        ON dbo.Notifications (UserId, IsRead, SentAt DESC);
END
GO

IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.SchemaMigrations WHERE MigrationName = N'20261128_014_security_threatguard_and_mfa.sql')
    BEGIN
        INSERT INTO dbo.SchemaMigrations (MigrationName, Sha256Hex, AppliedAt)
        VALUES (
            N'20261128_014_security_threatguard_and_mfa.sql',
            CONVERT(CHAR(64), HASHBYTES('SHA2_256', N'20261128_014_security_threatguard_and_mfa.sql'), 2),
            SYSUTCDATETIME()
        );
    END
END
GO

-- Migration 022: Persist MFA assurance on refresh-token sessions.
-- Existing sessions default to false and privileged users must authenticate with MFA again.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID(N'dbo.UserSessions', N'U') IS NULL
    THROW 51022, 'Migration 022 requires UserSessions from migration 002.', 1;
GO

IF COL_LENGTH(N'dbo.UserSessions', N'MfaAuthenticated') IS NULL
BEGIN
    ALTER TABLE dbo.UserSessions
        ADD MfaAuthenticated BIT NOT NULL
            CONSTRAINT DF_UserSessions_MfaAuthenticated DEFAULT (0) WITH VALUES;
END
GO

IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM dbo.SchemaMigrations WHERE MigrationName = N'20261130_022_privileged_session_mfa_assurance.sql')
BEGIN
    INSERT INTO dbo.SchemaMigrations (MigrationName, Sha256Hex, AppliedAt)
    VALUES (
        N'20261130_022_privileged_session_mfa_assurance.sql',
        CONVERT(CHAR(64), HASHBYTES('SHA2_256', N'20261130_022_privileged_session_mfa_assurance.sql'), 2),
        SYSUTCDATETIME());
END
GO

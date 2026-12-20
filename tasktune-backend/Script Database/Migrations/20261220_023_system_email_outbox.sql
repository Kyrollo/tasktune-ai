/*
  Migration 023: Durable transactional outbox for system emails (invitations, password resets, billing & security notices).
  Idempotent and transaction-wrapped. Records itself in dbo.SchemaMigrations.
*/
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.SystemEmailOutbox', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SystemEmailOutbox
    (
        EmailOutboxId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SystemEmailOutbox PRIMARY KEY,
        CompanyId INT NOT NULL,
        EmailKind NVARCHAR(40) NOT NULL,
        RecipientEmail NVARCHAR(255) NOT NULL,
        Subject NVARCHAR(200) NOT NULL,
        Body NVARCHAR(MAX) NOT NULL,
        Status NVARCHAR(20) NOT NULL CONSTRAINT DF_SystemEmailOutbox_Status DEFAULT N'Pending',
        Attempts INT NOT NULL CONSTRAINT DF_SystemEmailOutbox_Attempts DEFAULT 0,
        NextAttemptAt DATETIME2(3) NOT NULL,
        CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_SystemEmailOutbox_CreatedAt DEFAULT SYSUTCDATETIME(),
        SentAt DATETIME2(3) NULL,
        LastError NVARCHAR(2000) NULL,
        IdempotencyKey CHAR(64) NOT NULL,
        LeaseToken UNIQUEIDENTIFIER NULL,
        LeaseExpiresAt DATETIME2(3) NULL,
        RowVersion ROWVERSION NOT NULL,
        CONSTRAINT FK_SystemEmailOutbox_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId),
        CONSTRAINT CK_SystemEmailOutbox_Status CHECK (Status IN (N'Pending', N'Processing', N'Sent', N'Failed', N'DeadLetter'))
    );

    CREATE UNIQUE INDEX UX_SystemEmailOutbox_IdempotencyKey
        ON dbo.SystemEmailOutbox(IdempotencyKey);

    CREATE INDEX IX_SystemEmailOutbox_Status_NextAttempt_Lease
        ON dbo.SystemEmailOutbox(Status, NextAttemptAt, LeaseExpiresAt);

    CREATE INDEX IX_SystemEmailOutbox_Company_Status_NextAttempt
        ON dbo.SystemEmailOutbox(CompanyId, Status, NextAttemptAt);
END;

IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM dbo.SchemaMigrations WHERE MigrationName = N'20261220_023_system_email_outbox.sql')
BEGIN
    INSERT INTO dbo.SchemaMigrations (MigrationName, AppliedAt, Sha256Hex)
    VALUES (
        N'20261220_023_system_email_outbox.sql',
        SYSUTCDATETIME(),
        LOWER(CONVERT(VARCHAR(64), HASHBYTES('SHA2_256', N'20261220_023_system_email_outbox.sql'), 2))
    );
END;

COMMIT TRANSACTION;
GO

/*
  Migration 024: Deterministic invoice numbering sequence, subscription dunning timestamp,
  invoice payment-intent/refund tracking, webhook replay payload column, and BillingRefunds ledger.
  Idempotent and transaction-wrapped. Records itself in dbo.SchemaMigrations.
*/
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF NOT EXISTS (SELECT 1 FROM sys.sequences WHERE name = N'BillingInvoiceNumberSeq' AND schema_id = SCHEMA_ID(N'dbo'))
BEGIN
    CREATE SEQUENCE dbo.BillingInvoiceNumberSeq
        AS BIGINT
        START WITH 10000
        INCREMENT BY 1
        NO CACHE;
END;

IF COL_LENGTH(N'dbo.TenantSubscriptions', N'PastDueSince') IS NULL
BEGIN
    ALTER TABLE dbo.TenantSubscriptions ADD PastDueSince DATETIME2(3) NULL;
END;

IF COL_LENGTH(N'dbo.BillingInvoices', N'ExternalPaymentIntentId') IS NULL
BEGIN
    ALTER TABLE dbo.BillingInvoices ADD ExternalPaymentIntentId NVARCHAR(128) NULL;
END;

IF COL_LENGTH(N'dbo.BillingInvoices', N'RefundedCents') IS NULL
BEGIN
    ALTER TABLE dbo.BillingInvoices ADD RefundedCents INT NOT NULL CONSTRAINT DF_BillingInvoices_RefundedCents DEFAULT (0);
END;

IF COL_LENGTH(N'dbo.BillingInvoices', N'RefundedAt') IS NULL
BEGIN
    ALTER TABLE dbo.BillingInvoices ADD RefundedAt DATETIME2(3) NULL;
END;

IF COL_LENGTH(N'dbo.BillingWebhookEvents', N'RawPayloadJson') IS NULL
BEGIN
    ALTER TABLE dbo.BillingWebhookEvents ADD RawPayloadJson NVARCHAR(MAX) NULL;
END;

IF OBJECT_ID(N'dbo.BillingRefunds', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.BillingRefunds
    (
        RefundId         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_BillingRefunds PRIMARY KEY,
        CompanyId        INT                  NOT NULL,
        InvoiceId        BIGINT               NOT NULL,
        Provider         NVARCHAR(32)         NOT NULL,
        ExternalRefundId NVARCHAR(128)        NOT NULL,
        AmountCents      INT                  NOT NULL,
        Currency         NVARCHAR(10)         NOT NULL,
        Status           NVARCHAR(20)         NOT NULL,
        Reason           NVARCHAR(255)        NULL,
        CreatedAt        DATETIME2(3)         NOT NULL CONSTRAINT DF_BillingRefunds_CreatedAt DEFAULT SYSUTCDATETIME(),
        CONSTRAINT UQ_BillingRefunds_Provider_ExtId UNIQUE (Provider, ExternalRefundId),
        CONSTRAINT FK_BillingRefunds_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId),
        CONSTRAINT FK_BillingRefunds_Invoices FOREIGN KEY (InvoiceId) REFERENCES dbo.BillingInvoices(InvoiceId)
    );

    CREATE INDEX IX_BillingRefunds_Company_CreatedAt ON dbo.BillingRefunds(CompanyId, CreatedAt DESC);
END;

IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM dbo.SchemaMigrations WHERE MigrationName = N'20261220_024_billing_invoices_refunds_sequences.sql')
BEGIN
    INSERT INTO dbo.SchemaMigrations (MigrationName, AppliedAt, Sha256Hex)
    VALUES (
        N'20261220_024_billing_invoices_refunds_sequences.sql',
        SYSUTCDATETIME(),
        LOWER(CONVERT(VARCHAR(64), HASHBYTES('SHA2_256', N'20261220_024_billing_invoices_refunds_sequences.sql'), 2))
    );
END;

COMMIT TRANSACTION;
GO

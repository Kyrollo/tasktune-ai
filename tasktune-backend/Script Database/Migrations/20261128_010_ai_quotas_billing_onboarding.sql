-- Migration 010: Atomic AI Quota Reservations, Commercial Billing, Self-Service Onboarding & Tenant Data Exports
-- Safe and idempotent.

-- 1. Company AI kill-switch fields
IF COL_LENGTH(N'dbo.Companies', N'AiSuspended') IS NULL
BEGIN
    ALTER TABLE dbo.Companies
        ADD AiSuspended BIT NOT NULL CONSTRAINT DF_Companies_AiSuspended DEFAULT (0);
END
GO

IF COL_LENGTH(N'dbo.Companies', N'AiSuspensionReason') IS NULL
BEGIN
    ALTER TABLE dbo.Companies
        ADD AiSuspensionReason NVARCHAR(500) NULL;
END
GO

-- 2. Plan pricing columns
IF COL_LENGTH(N'dbo.SubscriptionPlans', N'MonthlyPriceCents') IS NULL
BEGIN
    ALTER TABLE dbo.SubscriptionPlans
        ADD MonthlyPriceCents INT NOT NULL CONSTRAINT DF_SubscriptionPlans_MonthlyPriceCents DEFAULT (0);
END
GO

IF COL_LENGTH(N'dbo.SubscriptionPlans', N'AnnualPriceCents') IS NULL
BEGIN
    ALTER TABLE dbo.SubscriptionPlans
        ADD AnnualPriceCents INT NOT NULL CONSTRAINT DF_SubscriptionPlans_AnnualPriceCents DEFAULT (0);
END
GO

IF COL_LENGTH(N'dbo.SubscriptionPlans', N'Currency') IS NULL
BEGIN
    ALTER TABLE dbo.SubscriptionPlans
        ADD Currency NVARCHAR(10) NOT NULL CONSTRAINT DF_SubscriptionPlans_Currency DEFAULT (N'USD');
END
GO

-- 3. Tenant subscription commercial lifecycle columns
IF COL_LENGTH(N'dbo.TenantSubscriptions', N'CancelAtPeriodEnd') IS NULL
BEGIN
    ALTER TABLE dbo.TenantSubscriptions
        ADD CancelAtPeriodEnd BIT NOT NULL CONSTRAINT DF_TenantSubscriptions_CancelAtPeriodEnd DEFAULT (0);
END
GO

IF COL_LENGTH(N'dbo.TenantSubscriptions', N'BillingInterval') IS NULL
BEGIN
    ALTER TABLE dbo.TenantSubscriptions
        ADD BillingInterval NVARCHAR(20) NOT NULL CONSTRAINT DF_TenantSubscriptions_BillingInterval DEFAULT (N'monthly');
END
GO

IF COL_LENGTH(N'dbo.TenantSubscriptions', N'ExternalSubscriptionId') IS NULL
BEGIN
    ALTER TABLE dbo.TenantSubscriptions
        ADD ExternalSubscriptionId NVARCHAR(128) NULL;
END
GO

IF COL_LENGTH(N'dbo.TenantSubscriptions', N'PriceCents') IS NULL
BEGIN
    ALTER TABLE dbo.TenantSubscriptions
        ADD PriceCents INT NOT NULL CONSTRAINT DF_TenantSubscriptions_PriceCents DEFAULT (0);
END
GO

IF COL_LENGTH(N'dbo.TenantSubscriptions', N'Currency') IS NULL
BEGIN
    ALTER TABLE dbo.TenantSubscriptions
        ADD Currency NVARCHAR(10) NOT NULL CONSTRAINT DF_TenantSubscriptions_Currency DEFAULT (N'USD');
END
GO

-- 4. Atomic AI usage reservations
IF OBJECT_ID(N'dbo.TenantAiUsageReservations', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TenantAiUsageReservations
    (
        ReservationId   BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_TenantAiUsageReservations PRIMARY KEY,
        CompanyId       INT                  NOT NULL,
        UserId          INT                  NOT NULL,
        AgentCode       NVARCHAR(64)         NOT NULL,
        ReservedTokens  BIGINT               NOT NULL,
        SettledTokens   BIGINT               NULL,
        Status          NVARCHAR(20)         NOT NULL CONSTRAINT DF_TenantAiUsageReservations_Status DEFAULT (N'Reserved'),
        IdempotencyKey  NVARCHAR(128)        NOT NULL,
        PeriodYearMonth INT                  NOT NULL,
        ExpiresAt       DATETIME2(3)         NOT NULL,
        CreatedAt       DATETIME2(3)         NOT NULL CONSTRAINT DF_TenantAiUsageReservations_CreatedAt DEFAULT SYSUTCDATETIME(),
        SettledAt       DATETIME2(3)         NULL,
        RowVersion      ROWVERSION           NOT NULL,
        CONSTRAINT FK_TenantAiUsageReservations_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId),
        CONSTRAINT FK_TenantAiUsageReservations_Users FOREIGN KEY (UserId) REFERENCES dbo.Users(UserId),
        CONSTRAINT UQ_TenantAiUsageReservations_Key UNIQUE (CompanyId, IdempotencyKey),
        CONSTRAINT CK_TenantAiUsageReservations_Status CHECK (Status IN (N'Reserved', N'Settled', N'Released', N'Expired'))
    );
    CREATE INDEX IX_TenantAiUsageReservations_Active ON dbo.TenantAiUsageReservations(CompanyId, PeriodYearMonth, Status, ExpiresAt);
END
GO

-- 5. AI provider cost ledger
IF OBJECT_ID(N'dbo.AiProviderCostLedger', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AiProviderCostLedger
    (
        LedgerId               BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AiProviderCostLedger PRIMARY KEY,
        CompanyId              INT                  NOT NULL,
        UserId                 INT                  NULL,
        AgentCode              NVARCHAR(64)         NOT NULL,
        Provider               NVARCHAR(40)         NOT NULL,
        Model                  NVARCHAR(100)        NOT NULL,
        InputTokens            BIGINT               NULL,
        OutputTokens           BIGINT               NULL,
        TotalTokens            BIGINT               NULL,
        EstimatedCostMicrosUsd BIGINT               NULL,
        LatencyMs              INT                  NULL,
        Succeeded              BIT                  NOT NULL,
        ErrorCode              NVARCHAR(100)        NULL,
        CreatedAt              DATETIME2(3)         NOT NULL CONSTRAINT DF_AiProviderCostLedger_CreatedAt DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_AiProviderCostLedger_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId)
    );
    CREATE INDEX IX_AiProviderCostLedger_Company_CreatedAt ON dbo.AiProviderCostLedger(CompanyId, CreatedAt DESC);
END
GO

-- 6. Billing customers, checkout sessions, webhooks, invoices
IF OBJECT_ID(N'dbo.BillingCustomers', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.BillingCustomers
    (
        BillingCustomerId  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_BillingCustomers PRIMARY KEY,
        CompanyId          INT               NOT NULL,
        Provider           NVARCHAR(32)      NOT NULL CONSTRAINT DF_BillingCustomers_Provider DEFAULT (N'sandbox'),
        ExternalCustomerId NVARCHAR(128)     NOT NULL,
        BillingEmail       NVARCHAR(255)     NOT NULL,
        CompanyLegalName   NVARCHAR(255)     NULL,
        TaxId              NVARCHAR(100)     NULL,
        CreatedAt          DATETIME2(3)      NOT NULL CONSTRAINT DF_BillingCustomers_CreatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedAt          DATETIME2(3)      NOT NULL CONSTRAINT DF_BillingCustomers_UpdatedAt DEFAULT SYSUTCDATETIME(),
        CONSTRAINT UQ_BillingCustomers_CompanyId UNIQUE (CompanyId),
        CONSTRAINT FK_BillingCustomers_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId) ON DELETE CASCADE
    );
END
GO

IF OBJECT_ID(N'dbo.BillingCheckoutSessions', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.BillingCheckoutSessions
    (
        CheckoutSessionId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_BillingCheckoutSessions PRIMARY KEY,
        CompanyId         INT                  NOT NULL,
        RequestedByUserId INT                  NOT NULL,
        PlanId            INT                  NOT NULL,
        BillingInterval   NVARCHAR(20)         NOT NULL,
        Provider          NVARCHAR(32)         NOT NULL,
        SessionToken      NVARCHAR(128)        NOT NULL,
        ExternalSessionId NVARCHAR(128)        NOT NULL,
        Status            NVARCHAR(20)         NOT NULL CONSTRAINT DF_BillingCheckoutSessions_Status DEFAULT (N'Pending'),
        AmountCents       INT                  NOT NULL,
        Currency          NVARCHAR(10)         NOT NULL,
        CheckoutUrl       NVARCHAR(500)        NOT NULL,
        CreatedAt         DATETIME2(3)         NOT NULL CONSTRAINT DF_BillingCheckoutSessions_CreatedAt DEFAULT SYSUTCDATETIME(),
        CompletedAt       DATETIME2(3)         NULL,
        ExpiresAt         DATETIME2(3)         NOT NULL,
        CONSTRAINT UQ_BillingCheckoutSessions_Token UNIQUE (SessionToken),
        CONSTRAINT FK_BillingCheckoutSessions_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId),
        CONSTRAINT FK_BillingCheckoutSessions_Plans FOREIGN KEY (PlanId) REFERENCES dbo.SubscriptionPlans(PlanId)
    );
    CREATE INDEX IX_BillingCheckoutSessions_Company_CreatedAt ON dbo.BillingCheckoutSessions(CompanyId, CreatedAt DESC);
END
GO

IF OBJECT_ID(N'dbo.BillingWebhookEvents', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.BillingWebhookEvents
    (
        WebhookEventId  BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_BillingWebhookEvents PRIMARY KEY,
        Provider        NVARCHAR(32)         NOT NULL,
        ExternalEventId NVARCHAR(128)        NOT NULL,
        EventType       NVARCHAR(100)        NOT NULL,
        CompanyId       INT                  NULL,
        PayloadHash     NVARCHAR(64)         NOT NULL,
        Status          NVARCHAR(20)         NOT NULL,
        ErrorMessage    NVARCHAR(1000)       NULL,
        ReceivedAt      DATETIME2(3)         NOT NULL CONSTRAINT DF_BillingWebhookEvents_ReceivedAt DEFAULT SYSUTCDATETIME(),
        ProcessedAt     DATETIME2(3)         NULL,
        CONSTRAINT UQ_BillingWebhookEvents_Event UNIQUE (Provider, ExternalEventId)
    );
END
GO

IF OBJECT_ID(N'dbo.BillingInvoices', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.BillingInvoices
    (
        InvoiceId         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_BillingInvoices PRIMARY KEY,
        CompanyId         INT                  NOT NULL,
        SubscriptionId    INT                  NULL,
        InvoiceNumber     NVARCHAR(64)         NOT NULL,
        ExternalInvoiceId NVARCHAR(128)        NULL,
        Status            NVARCHAR(20)         NOT NULL,
        AmountCents       INT                  NOT NULL,
        Currency          NVARCHAR(10)         NOT NULL,
        BillingInterval   NVARCHAR(20)         NOT NULL,
        PlanCode          NVARCHAR(64)         NOT NULL,
        PeriodStart       DATETIME2(3)         NOT NULL,
        PeriodEnd         DATETIME2(3)         NOT NULL,
        IssuedAt          DATETIME2(3)         NOT NULL CONSTRAINT DF_BillingInvoices_IssuedAt DEFAULT SYSUTCDATETIME(),
        PaidAt            DATETIME2(3)         NULL,
        CONSTRAINT UQ_BillingInvoices_Number UNIQUE (InvoiceNumber),
        CONSTRAINT FK_BillingInvoices_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId)
    );
    CREATE INDEX IX_BillingInvoices_Company_IssuedAt ON dbo.BillingInvoices(CompanyId, IssuedAt DESC);
END
GO

-- 7. Tenant onboarding state & data exports
IF OBJECT_ID(N'dbo.TenantOnboardingStates', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TenantOnboardingStates
    (
        CompanyId               INT          NOT NULL CONSTRAINT PK_TenantOnboardingStates PRIMARY KEY,
        CurrentStep             NVARCHAR(50) NOT NULL CONSTRAINT DF_TenantOnboardingStates_Step DEFAULT (N'profile'),
        CompanyProfileCompleted BIT          NOT NULL CONSTRAINT DF_TenantOnboardingStates_Profile DEFAULT (0),
        DepartmentsSeeded       BIT          NOT NULL CONSTRAINT DF_TenantOnboardingStates_Depts DEFAULT (0),
        TeamInvited             BIT          NOT NULL CONSTRAINT DF_TenantOnboardingStates_Team DEFAULT (0),
        FirstProjectCreated     BIT          NOT NULL CONSTRAINT DF_TenantOnboardingStates_Project DEFAULT (0),
        AiConfigured            BIT          NOT NULL CONSTRAINT DF_TenantOnboardingStates_Ai DEFAULT (0),
        CompletedAt             DATETIME2(3) NULL,
        UpdatedAt               DATETIME2(3) NOT NULL CONSTRAINT DF_TenantOnboardingStates_UpdatedAt DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_TenantOnboardingStates_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId) ON DELETE CASCADE
    );
END
GO

IF OBJECT_ID(N'dbo.TenantDataExportRequests', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TenantDataExportRequests
    (
        ExportRequestId   BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_TenantDataExportRequests PRIMARY KEY,
        CompanyId         INT                  NOT NULL,
        RequestedByUserId INT                  NOT NULL,
        Status            NVARCHAR(20)         NOT NULL,
        Format            NVARCHAR(16)         NOT NULL CONSTRAINT DF_TenantDataExportRequests_Format DEFAULT (N'zip'),
        FileSizeBytes     BIGINT               NULL,
        Sha256Hex         NVARCHAR(64)         NULL,
        CreatedAt         DATETIME2(3)         NOT NULL CONSTRAINT DF_TenantDataExportRequests_CreatedAt DEFAULT SYSUTCDATETIME(),
        CompletedAt       DATETIME2(3)         NULL,
        CONSTRAINT FK_TenantDataExportRequests_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId),
        CONSTRAINT FK_TenantDataExportRequests_Users FOREIGN KEY (RequestedByUserId) REFERENCES dbo.Users(UserId)
    );
    CREATE INDEX IX_TenantDataExportRequests_Company_CreatedAt ON dbo.TenantDataExportRequests(CompanyId, CreatedAt DESC);
END
GO

-- 8. Commercial Subscription Plans & Feature Matrix
MERGE dbo.SubscriptionPlans AS target
USING (VALUES
    (N'starter',    N'Starter',    N'For small agile teams launching structured AI work management.',  1, 15,  5368709120,   250000,   4900,   49000,  N'USD'),
    (N'growth',     N'Growth',     N'For scaling departments needing full AI orchestration & analytics.',1, 75,  53687091200,  2000000,  19900,  199000, N'USD'),
    (N'enterprise', N'Enterprise', N'Unlimited capacity, executive AI telemetry & compliance exports.',  1, NULL, NULL,        NULL,     49900,  499000, N'USD')
) AS src (Code, Name, Description, IsActive, MaxUsers, MaxStorageBytes, MonthlyAiTokenLimit, MonthlyPriceCents, AnnualPriceCents, Currency)
ON target.Code = src.Code
WHEN MATCHED THEN
    UPDATE SET
        Name = src.Name,
        Description = src.Description,
        IsActive = src.IsActive,
        MaxUsers = src.MaxUsers,
        MaxStorageBytes = src.MaxStorageBytes,
        MonthlyAiTokenLimit = src.MonthlyAiTokenLimit,
        MonthlyPriceCents = src.MonthlyPriceCents,
        AnnualPriceCents = src.AnnualPriceCents,
        Currency = src.Currency,
        UpdatedAt = SYSUTCDATETIME()
WHEN NOT MATCHED THEN
    INSERT (Code, Name, Description, IsActive, MaxUsers, MaxStorageBytes, MonthlyAiTokenLimit, MonthlyPriceCents, AnnualPriceCents, Currency)
    VALUES (src.Code, src.Name, src.Description, src.IsActive, src.MaxUsers, src.MaxStorageBytes, src.MonthlyAiTokenLimit, src.MonthlyPriceCents, src.AnnualPriceCents, src.Currency);
GO

;WITH FeatureMatrix AS (
    SELECT N'legacy' AS PlanCode, N'ai.chat' AS FeatureCode, CAST(1 AS BIT) AS IsEnabled UNION ALL
    SELECT N'legacy',     N'ai.task_guidance',         1 UNION ALL
    SELECT N'legacy',     N'ai.progress_analysis',     1 UNION ALL
    SELECT N'legacy',     N'ai.reports',               1 UNION ALL
    SELECT N'legacy',     N'ai.email_recommendations', 1 UNION ALL
    SELECT N'legacy',     N'analytics.executive',      1 UNION ALL
    SELECT N'legacy',     N'security.audit_export',    1 UNION ALL
    SELECT N'starter',    N'ai.chat',                  1 UNION ALL
    SELECT N'starter',    N'ai.task_guidance',         1 UNION ALL
    SELECT N'starter',    N'ai.progress_analysis',     1 UNION ALL
    SELECT N'starter',    N'ai.reports',               1 UNION ALL
    SELECT N'starter',    N'ai.email_recommendations', 0 UNION ALL
    SELECT N'starter',    N'analytics.executive',      0 UNION ALL
    SELECT N'starter',    N'security.audit_export',    0 UNION ALL
    SELECT N'growth',     N'ai.chat',                  1 UNION ALL
    SELECT N'growth',     N'ai.task_guidance',         1 UNION ALL
    SELECT N'growth',     N'ai.progress_analysis',     1 UNION ALL
    SELECT N'growth',     N'ai.reports',               1 UNION ALL
    SELECT N'growth',     N'ai.email_recommendations', 1 UNION ALL
    SELECT N'growth',     N'analytics.executive',      1 UNION ALL
    SELECT N'growth',     N'security.audit_export',    1 UNION ALL
    SELECT N'enterprise', N'ai.chat',                  1 UNION ALL
    SELECT N'enterprise', N'ai.task_guidance',         1 UNION ALL
    SELECT N'enterprise', N'ai.progress_analysis',     1 UNION ALL
    SELECT N'enterprise', N'ai.reports',               1 UNION ALL
    SELECT N'enterprise', N'ai.email_recommendations', 1 UNION ALL
    SELECT N'enterprise', N'analytics.executive',      1 UNION ALL
    SELECT N'enterprise', N'security.audit_export',    1
)
MERGE dbo.SubscriptionPlanFeatures AS target
USING (
    SELECT p.PlanId, fm.FeatureCode, fm.IsEnabled
    FROM FeatureMatrix fm
    INNER JOIN dbo.SubscriptionPlans p ON p.Code = fm.PlanCode
) AS src
ON target.PlanId = src.PlanId AND target.FeatureCode = src.FeatureCode
WHEN MATCHED THEN
    UPDATE SET IsEnabled = src.IsEnabled
WHEN NOT MATCHED THEN
    INSERT (PlanId, FeatureCode, IsEnabled) VALUES (src.PlanId, src.FeatureCode, src.IsEnabled);
GO

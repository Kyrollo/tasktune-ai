-- Migration 011: BYOK User-Supplied AI Token Model & Dedicated Platform Owner Isolation
-- Safe, idempotent, zero data loss.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Distinguish the internal platform host record from customer tenant workspaces
IF COL_LENGTH(N'dbo.Companies', N'IsPlatformHost') IS NULL
BEGIN
    ALTER TABLE dbo.Companies
        ADD IsPlatformHost BIT NOT NULL CONSTRAINT DF_Companies_IsPlatformHost DEFAULT (0);
END
GO

-- 2. Normalize all commercial plans to BYOK (user-supplied provider keys, zero platform token caps)
UPDATE dbo.SubscriptionPlans
SET MonthlyAiTokenLimit = NULL,
    Description = CASE Code
        WHEN N'starter' THEN N'For small agile teams launching structured AI work management (BYOK provider keys).'
        WHEN N'growth' THEN N'For scaling departments needing full AI orchestration & analytics (BYOK provider keys).'
        WHEN N'enterprise' THEN N'Full organization scale, executive AI telemetry & compliance exports (BYOK provider keys).'
        ELSE Description
    END,
    UpdatedAt = SYSUTCDATETIME()
WHERE Code IN (N'legacy', N'starter', N'growth', N'enterprise');
GO

-- 3. Remove duplicate singular 'ai.email_recommendation' feature row while guaranteeing canonical plural 'ai.email_recommendations'
IF EXISTS (SELECT 1 FROM dbo.SubscriptionPlanFeatures WHERE FeatureCode = N'ai.email_recommendation')
BEGIN
    INSERT INTO dbo.SubscriptionPlanFeatures (PlanId, FeatureCode, IsEnabled, LimitValue)
    SELECT f.PlanId, N'ai.email_recommendations', f.IsEnabled, f.LimitValue
    FROM dbo.SubscriptionPlanFeatures f
    WHERE f.FeatureCode = N'ai.email_recommendation'
      AND NOT EXISTS (
          SELECT 1
          FROM dbo.SubscriptionPlanFeatures existing
          WHERE existing.PlanId = f.PlanId AND existing.FeatureCode = N'ai.email_recommendations'
      );

    DELETE FROM dbo.SubscriptionPlanFeatures
    WHERE FeatureCode = N'ai.email_recommendation';
END
GO

-- 4. Track migration in SchemaMigrations if present
IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.SchemaMigrations WHERE MigrationName = N'20261128_011_byok_plans_and_platform_owner.sql')
    BEGIN
        INSERT INTO dbo.SchemaMigrations (MigrationName, Sha256Hex, AppliedAt)
        VALUES (
            N'20261128_011_byok_plans_and_platform_owner.sql',
            CONVERT(CHAR(64), HASHBYTES('SHA2_256', N'20261128_011_byok_plans_and_platform_owner.sql'), 2),
            SYSUTCDATETIME()
        );
    END
END
GO

-- Migration 021: Seed HR Workforce, Leave, Attendance & Payroll Module Entitlements
-- Safe, idempotent, zero data loss.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

INSERT INTO dbo.SubscriptionPlanFeatures (PlanId, FeatureCode, IsEnabled, LimitValue)
SELECT p.PlanId, v.FeatureCode, 1, NULL
FROM dbo.SubscriptionPlans p
CROSS JOIN (VALUES
    (N'hr.core_hr'),
    (N'hr.leave'),
    (N'hr.attendance'),
    (N'hr.workforce'),
    (N'hr.payroll')
) AS v(FeatureCode)
WHERE p.Code IN (N'legacy', N'starter', N'growth', N'enterprise')
  AND NOT EXISTS (
      SELECT 1
      FROM dbo.SubscriptionPlanFeatures f
      WHERE f.PlanId = p.PlanId AND f.FeatureCode = v.FeatureCode
  );
GO

IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NOT NULL
BEGIN
    INSERT INTO dbo.SchemaMigrations (MigrationName, Sha256Hex, AppliedAt)
    SELECT m.MigrationName,
           CONVERT(CHAR(64), HASHBYTES('SHA2_256', m.MigrationName), 2),
           SYSUTCDATETIME()
    FROM (VALUES
        (N'20261129_015_employee_access_and_reporting.sql'),
        (N'20261129_016_leave_management.sql'),
        (N'20261129_017_attendance_and_shifts.sql'),
        (N'20261129_018_attendance_system_capture_source.sql'),
        (N'20261129_019_hr_workforce_lifecycle.sql'),
        (N'20261129_020_payroll_foundation.sql'),
        (N'20261129_021_hr_module_feature_entitlements.sql')
    ) AS m(MigrationName)
    WHERE NOT EXISTS (
        SELECT 1 FROM dbo.SchemaMigrations existing WHERE existing.MigrationName = m.MigrationName
    );
END
GO

-- ============================================================================
-- TaskTune AI — Idempotent Real Multi-Tenant Development Seed
-- Safe to execute multiple times against an existing migrated TaskTuneAIDatabase.
-- NEVER drops tables or resets existing Company 1 operational history.
-- ============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @Now DATETIME2 = SYSUTCDATETIME();
DECLARE @Today DATE = CAST(@Now AS DATE);
DECLARE @DevPasswordHash NVARCHAR(200) = N'$2a$11$cBeiAVVquuEeDHEq1yzokOWe8u/Xl2WNzpzungUr0CO73ihvQJnDm';

BEGIN TRANSACTION;
BEGIN TRY
    -- 1. Normalize Emails and upgrade any legacy non-BCrypt PasswordHash rows
    UPDATE dbo.Users
    SET Email = LOWER(LTRIM(RTRIM(Email))),
        UpdatedAt = @Now
    WHERE Email <> LOWER(LTRIM(RTRIM(Email))) COLLATE Latin1_General_CS_AS;

    UPDATE dbo.Users
    SET PasswordHash = @DevPasswordHash,
        UpdatedAt = @Now
    WHERE PasswordHash IS NULL OR PasswordHash NOT LIKE N'$2%';

    -- 2. Company 1: TaskTune Demo Corp — Active + Growth Plan + Billing + Onboarding
    UPDATE dbo.Companies
    SET Status = N'Active',
        SuspendedAt = NULL,
        AiSuspended = 0,
        AiSuspensionReason = NULL,
        IsPlatformHost = 0,
        UpdatedAt = @Now
    WHERE CompanyId = 1;

    DECLARE @GrowthPlanId INT = (SELECT TOP 1 PlanId FROM dbo.SubscriptionPlans WHERE Code = N'growth');
    DECLARE @StarterPlanId INT = (SELECT TOP 1 PlanId FROM dbo.SubscriptionPlans WHERE Code = N'starter');
    IF @GrowthPlanId IS NULL OR @StarterPlanId IS NULL
        THROW 51000, 'SubscriptionPlans (starter/growth) must be seeded via migration 010 before running this seed.', 1;

    DECLARE @GrowthPriceCents INT = ISNULL((SELECT MonthlyPriceCents FROM dbo.SubscriptionPlans WHERE PlanId = @GrowthPlanId), 19900);
    DECLARE @StarterPriceCents INT = ISNULL((SELECT MonthlyPriceCents FROM dbo.SubscriptionPlans WHERE PlanId = @StarterPlanId), 4900);

    IF EXISTS (SELECT 1 FROM dbo.TenantSubscriptions WHERE CompanyId = 1)
    BEGIN
        UPDATE dbo.TenantSubscriptions
        SET PlanId = @GrowthPlanId,
            Status = N'Active',
            BillingInterval = N'monthly',
            PriceCents = @GrowthPriceCents,
            Currency = N'USD',
            CancelAtPeriodEnd = 0,
            StartsAt = DATEADD(DAY, -15, @Now),
            EndsAt = DATEADD(DAY, 350, @Now),
            ExternalSubscriptionId = ISNULL(ExternalSubscriptionId, N'sub_sandbox_demo_001'),
            UpdatedAt = @Now
        WHERE CompanyId = 1;
    END
    ELSE
    BEGIN
        INSERT INTO dbo.TenantSubscriptions
            (CompanyId, PlanId, Status, StartsAt, EndsAt, CreatedAt, UpdatedAt, CancelAtPeriodEnd, BillingInterval, ExternalSubscriptionId, PriceCents, Currency)
        VALUES
            (1, @GrowthPlanId, N'Active', DATEADD(DAY, -15, @Now), DATEADD(DAY, 350, @Now), @Now, @Now, 0, N'monthly', N'sub_sandbox_demo_001', @GrowthPriceCents, N'USD');
    END

    DECLARE @DemoSubId INT = (SELECT TOP 1 SubscriptionId FROM dbo.TenantSubscriptions WHERE CompanyId = 1);

    IF NOT EXISTS (SELECT 1 FROM dbo.BillingCustomers WHERE CompanyId = 1)
    BEGIN
        INSERT INTO dbo.BillingCustomers
            (CompanyId, Provider, ExternalCustomerId, BillingEmail, CompanyLegalName, TaxId, CreatedAt, UpdatedAt)
        VALUES
            (1, N'sandbox', N'cus_tt_demo_0001', N'billing@tasktune.ai', N'TaskTune Demo Corp Inc.', N'US-94-3829104', @Now, @Now);
    END

    IF NOT EXISTS (SELECT 1 FROM dbo.BillingInvoices WHERE CompanyId = 1 AND InvoiceNumber = N'INV-2026-0001')
    BEGIN
        INSERT INTO dbo.BillingInvoices
            (CompanyId, SubscriptionId, InvoiceNumber, ExternalInvoiceId, Status, AmountCents, Currency, BillingInterval, PlanCode, PeriodStart, PeriodEnd, IssuedAt, PaidAt)
        VALUES
            (1, @DemoSubId, N'INV-2026-0001', N'in_sandbox_demo_0001', N'Paid', @GrowthPriceCents, N'USD', N'monthly', N'growth',
             DATEADD(DAY, -15, @Now), DATEADD(DAY, 15, @Now), DATEADD(DAY, -15, @Now), DATEADD(DAY, -15, @Now));
    END

    IF EXISTS (SELECT 1 FROM dbo.TenantOnboardingStates WHERE CompanyId = 1)
    BEGIN
        UPDATE dbo.TenantOnboardingStates
        SET CurrentStep = N'completed',
            CompanyProfileCompleted = 1,
            DepartmentsSeeded = 1,
            TeamInvited = 1,
            FirstProjectCreated = 1,
            AiConfigured = 1,
            CompletedAt = ISNULL(CompletedAt, @Now),
            UpdatedAt = @Now
        WHERE CompanyId = 1;
    END
    ELSE
    BEGIN
        INSERT INTO dbo.TenantOnboardingStates
            (CompanyId, CurrentStep, CompanyProfileCompleted, DepartmentsSeeded, TeamInvited, FirstProjectCreated, AiConfigured, CompletedAt, UpdatedAt)
        VALUES
            (1, N'completed', 1, 1, 1, 1, 1, @Now, @Now);
    END

    -- Company 1 RolePermissions (aligned with RolePermissionsController resources)
    DECLARE @RolePermSeed TABLE (Role TINYINT NOT NULL, Resource NVARCHAR(100) NOT NULL, Action NVARCHAR(50) NOT NULL, CanPerform BIT NOT NULL);
    INSERT INTO @RolePermSeed (Role, Resource, Action, CanPerform) VALUES
        -- Admin (5)
        (5, N'dashboard', N'access', 1), (5, N'projects', N'access', 1), (5, N'projects', N'create', 1), (5, N'projects', N'update', 1), (5, N'projects', N'delete', 1),
        (5, N'tasks', N'access', 1), (5, N'tasks', N'create', 1), (5, N'tasks', N'update', 1), (5, N'tasks', N'delete', 1),
        (5, N'evaluations', N'access', 1), (5, N'evaluations', N'create', 1),
        (5, N'reports', N'access', 1), (5, N'reports', N'create', 1),
        (5, N'communications', N'access', 1), (5, N'communications', N'create', 1), (5, N'communications', N'approve', 1),
        (5, N'users', N'access', 1), (5, N'users', N'create', 1), (5, N'users', N'update', 1), (5, N'users', N'delete', 1),
        (5, N'ai', N'access', 1), (5, N'ai', N'update', 1),
        (5, N'role_permissions', N'access', 1), (5, N'role_permissions', N'update', 1),
        (5, N'org_chart', N'access', 1), (5, N'audit', N'access', 1), (5, N'audit', N'export', 1),
        (5, N'billing', N'access', 1), (5, N'billing', N'update', 1), (5, N'settings', N'access', 1),
        -- CEO (4)
        (4, N'dashboard', N'access', 1), (4, N'projects', N'access', 1), (4, N'projects', N'create', 1), (4, N'projects', N'update', 1), (4, N'projects', N'delete', 1),
        (4, N'tasks', N'access', 1), (4, N'tasks', N'create', 1), (4, N'tasks', N'update', 1), (4, N'tasks', N'delete', 1),
        (4, N'evaluations', N'access', 1), (4, N'evaluations', N'create', 1),
        (4, N'reports', N'access', 1), (4, N'reports', N'create', 1),
        (4, N'communications', N'access', 1), (4, N'communications', N'create', 1), (4, N'communications', N'approve', 1),
        (4, N'users', N'access', 1), (4, N'users', N'update', 1),
        (4, N'ai', N'access', 1), (4, N'ai', N'update', 1),
        (4, N'role_permissions', N'access', 1), (4, N'role_permissions', N'update', 1),
        (4, N'org_chart', N'access', 1), (4, N'audit', N'access', 1), (4, N'audit', N'export', 1),
        (4, N'billing', N'access', 1), (4, N'billing', N'update', 1), (4, N'settings', N'access', 1),
        -- HR (3)
        (3, N'dashboard', N'access', 1), (3, N'users', N'access', 1), (3, N'users', N'update', 1),
        (3, N'evaluations', N'access', 1), (3, N'reports', N'access', 1), (3, N'reports', N'create', 1),
        (3, N'communications', N'access', 1), (3, N'communications', N'create', 1), (3, N'communications', N'approve', 1),
        (3, N'org_chart', N'access', 1), (3, N'settings', N'access', 1),
        -- Manager (2)
        (2, N'dashboard', N'access', 1), (2, N'projects', N'access', 1), (2, N'projects', N'create', 1), (2, N'projects', N'update', 1),
        (2, N'tasks', N'access', 1), (2, N'tasks', N'create', 1), (2, N'tasks', N'update', 1),
        (2, N'evaluations', N'access', 1), (2, N'evaluations', N'create', 1),
        (2, N'reports', N'access', 1), (2, N'org_chart', N'access', 1), (2, N'settings', N'access', 1),
        -- Supervisor (1)
        (1, N'dashboard', N'access', 1), (1, N'projects', N'access', 1), (1, N'projects', N'create', 1), (1, N'projects', N'update', 1),
        (1, N'tasks', N'access', 1), (1, N'tasks', N'create', 1), (1, N'tasks', N'update', 1),
        (1, N'evaluations', N'access', 1), (1, N'evaluations', N'create', 1),
        (1, N'reports', N'access', 1), (1, N'org_chart', N'access', 1), (1, N'settings', N'access', 1),
        -- Employee (0)
        (0, N'dashboard', N'access', 1), (0, N'projects', N'access', 1),
        (0, N'tasks', N'access', 1), (0, N'evaluations', N'access', 1),
        (0, N'org_chart', N'access', 1), (0, N'settings', N'access', 1);

    INSERT INTO dbo.RolePermissions (CompanyId, Role, Resource, Action, CanPerform, CreatedAt)
    SELECT 1, s.Role, s.Resource, s.Action, s.CanPerform, @Now
    FROM @RolePermSeed s
    WHERE NOT EXISTS (
        SELECT 1 FROM dbo.RolePermissions rp
        WHERE rp.CompanyId = 1 AND rp.Role = s.Role AND rp.Resource = s.Resource AND rp.Action = s.Action
    );

    -- Company 1 TaskDependencies (Tasks 1..4)
    IF EXISTS (SELECT 1 FROM dbo.Tasks WHERE TaskId = 1)
       AND EXISTS (SELECT 1 FROM dbo.Tasks WHERE TaskId = 2)
       AND NOT EXISTS (SELECT 1 FROM dbo.TaskDependencies WHERE TaskId = 2 AND DependsOnTaskId = 1)
    BEGIN
        INSERT INTO dbo.TaskDependencies (TaskId, DependsOnTaskId, DependencyType, CreatedAt)
        VALUES (2, 1, 0, @Now);
    END

    IF EXISTS (SELECT 1 FROM dbo.Tasks WHERE TaskId = 3)
       AND EXISTS (SELECT 1 FROM dbo.Tasks WHERE TaskId = 4)
       AND NOT EXISTS (SELECT 1 FROM dbo.TaskDependencies WHERE TaskId = 4 AND DependsOnTaskId = 3)
    BEGIN
        INSERT INTO dbo.TaskDependencies (TaskId, DependsOnTaskId, DependencyType, CreatedAt)
        VALUES (4, 3, 0, @Now);
    END

    -- Company 1 Bugs (including resolved bug verifying Bugs.ResolvedAt)
    IF EXISTS (SELECT 1 FROM dbo.Tasks WHERE TaskId = 1)
       AND EXISTS (SELECT 1 FROM dbo.Users WHERE UserId = 2)
       AND NOT EXISTS (SELECT 1 FROM dbo.Bugs WHERE TaskId = 1 AND BugDescription LIKE N'Responsive nav overflow%')
    BEGIN
        INSERT INTO dbo.Bugs (TaskId, ReportedBy, BugDescription, Status, RiskLevel, CreatedAt, ResolvedAt)
        VALUES (1, 2, N'Responsive nav overflow on tablet breakpoints fixed and verified.', 2, 1, DATEADD(DAY, -3, @Now), @Now);
    END

    IF EXISTS (SELECT 1 FROM dbo.Tasks WHERE TaskId = 2)
       AND EXISTS (SELECT 1 FROM dbo.Users WHERE UserId = 3)
       AND NOT EXISTS (SELECT 1 FROM dbo.Bugs WHERE TaskId = 2 AND BugDescription LIKE N'OAuth callback state validation%')
    BEGIN
        INSERT INTO dbo.Bugs (TaskId, ReportedBy, BugDescription, Status, RiskLevel, CreatedAt, ResolvedAt)
        VALUES (2, 3, N'OAuth callback state validation needs edge-case unit test before sign-off.', 0, 2, DATEADD(DAY, -1, @Now), NULL);
    END

    -- Company 1 Executive Report
    IF EXISTS (SELECT 1 FROM dbo.Users WHERE UserId = 4)
       AND NOT EXISTS (SELECT 1 FROM dbo.Reports WHERE CompanyId = 1 AND Title = N'Q4 Operations & AI Readiness Baseline')
    BEGIN
        INSERT INTO dbo.Reports
            (CompanyId, GeneratedBy, ReportType, Title, DataJson, FilePath, CreatedAt, MetadataJson, GeneratedAt, ReportPeriodStart, ReportPeriodEnd)
        VALUES
            (1, 4, 0, N'Q4 Operations & AI Readiness Baseline',
             N'{"summary":"Active engineering and product milestones progressing steadily with multi-tenant SaaS controls online.","totalTasks":5,"completedTasks":1,"avgCompletion":49.0,"overallHealth":"good"}',
             NULL, @Now,
             N'{"source":"seed","overall_health":"good","recommended_actions":["Unblock Task 2 dependencies"]}',
             @Now, DATEADD(DAY, -30, @Today), @Today);
    END

    -- 3. Company 2: Apex Digital Labs (Starter Plan, Multi-Tenant Isolation Proof)
    DECLARE @ApexCompanyId INT = (SELECT TOP 1 CompanyId FROM dbo.Companies WHERE CompanyName = N'Apex Digital Labs');
    IF @ApexCompanyId IS NULL
    BEGIN
        INSERT INTO dbo.Companies (CompanyName, IndustryPrimary, IndustrySecondary, SettingsJson, CreatedAt, UpdatedAt, Status, SuspendedAt, AiSuspended, AiSuspensionReason)
        VALUES (N'Apex Digital Labs', N'SaaS & Cloud', N'FinTech Engineering', N'{}', @Now, @Now, N'Active', NULL, 0, NULL);
        SET @ApexCompanyId = SCOPE_IDENTITY();
    END

    IF NOT EXISTS (SELECT 1 FROM dbo.TenantSubscriptions WHERE CompanyId = @ApexCompanyId)
    BEGIN
        INSERT INTO dbo.TenantSubscriptions
            (CompanyId, PlanId, Status, StartsAt, EndsAt, CreatedAt, UpdatedAt, CancelAtPeriodEnd, BillingInterval, ExternalSubscriptionId, PriceCents, Currency)
        VALUES
            (@ApexCompanyId, @StarterPlanId, N'Active', DATEADD(DAY, -7, @Now), DATEADD(DAY, 23, @Now), @Now, @Now, 0, N'monthly', N'sub_sandbox_apex_001', @StarterPriceCents, N'USD');
    END

    DECLARE @ApexSubId INT = (SELECT TOP 1 SubscriptionId FROM dbo.TenantSubscriptions WHERE CompanyId = @ApexCompanyId);

    IF NOT EXISTS (SELECT 1 FROM dbo.BillingCustomers WHERE CompanyId = @ApexCompanyId)
    BEGIN
        INSERT INTO dbo.BillingCustomers
            (CompanyId, Provider, ExternalCustomerId, BillingEmail, CompanyLegalName, TaxId, CreatedAt, UpdatedAt)
        VALUES
            (@ApexCompanyId, N'sandbox', N'cus_tt_apex_0001', N'finance@apexlabs.io', N'Apex Digital Labs Ltd.', N'UK-88-4019283', @Now, @Now);
    END

    IF NOT EXISTS (SELECT 1 FROM dbo.BillingInvoices WHERE CompanyId = @ApexCompanyId AND InvoiceNumber = N'INV-APEX-0001')
    BEGIN
        INSERT INTO dbo.BillingInvoices
            (CompanyId, SubscriptionId, InvoiceNumber, ExternalInvoiceId, Status, AmountCents, Currency, BillingInterval, PlanCode, PeriodStart, PeriodEnd, IssuedAt, PaidAt)
        VALUES
            (@ApexCompanyId, @ApexSubId, N'INV-APEX-0001', N'in_sandbox_apex_0001', N'Paid', @StarterPriceCents, N'USD', N'monthly', N'starter',
             DATEADD(DAY, -7, @Now), DATEADD(DAY, 23, @Now), DATEADD(DAY, -7, @Now), DATEADD(DAY, -7, @Now));
    END

    IF NOT EXISTS (SELECT 1 FROM dbo.TenantOnboardingStates WHERE CompanyId = @ApexCompanyId)
    BEGIN
        INSERT INTO dbo.TenantOnboardingStates
            (CompanyId, CurrentStep, CompanyProfileCompleted, DepartmentsSeeded, TeamInvited, FirstProjectCreated, AiConfigured, CompletedAt, UpdatedAt)
        VALUES
            (@ApexCompanyId, N'completed', 1, 1, 1, 1, 0, @Now, @Now);
    END

    INSERT INTO dbo.RolePermissions (CompanyId, Role, Resource, Action, CanPerform, CreatedAt)
    SELECT @ApexCompanyId, s.Role, s.Resource, s.Action, s.CanPerform, @Now
    FROM @RolePermSeed s
    WHERE NOT EXISTS (
        SELECT 1 FROM dbo.RolePermissions rp
        WHERE rp.CompanyId = @ApexCompanyId AND rp.Role = s.Role AND rp.Resource = s.Resource AND rp.Action = s.Action
    );

    -- Apex Departments
    IF NOT EXISTS (SELECT 1 FROM dbo.Departments WHERE CompanyId = @ApexCompanyId AND DepartmentName = N'Executive Leadership')
    BEGIN
        INSERT INTO dbo.Departments (CompanyId, DepartmentName, Description, ParentDepartmentId, CreatedAt, UpdatedAt)
        VALUES (@ApexCompanyId, N'Executive Leadership', N'Tenant executive direction and governance', NULL, @Now, @Now);
    END
    DECLARE @ApexExecDeptId INT = (SELECT TOP 1 DepartmentId FROM dbo.Departments WHERE CompanyId = @ApexCompanyId AND DepartmentName = N'Executive Leadership');

    IF NOT EXISTS (SELECT 1 FROM dbo.Departments WHERE CompanyId = @ApexCompanyId AND DepartmentName = N'Platform Engineering')
    BEGIN
        INSERT INTO dbo.Departments (CompanyId, DepartmentName, Description, ParentDepartmentId, CreatedAt, UpdatedAt)
        VALUES (@ApexCompanyId, N'Platform Engineering', N'Cloud infrastructure and API delivery', @ApexExecDeptId, @Now, @Now);
    END
    DECLARE @ApexEngDeptId INT = (SELECT TOP 1 DepartmentId FROM dbo.Departments WHERE CompanyId = @ApexCompanyId AND DepartmentName = N'Platform Engineering');

    -- Apex Positions
    IF NOT EXISTS (SELECT 1 FROM dbo.Positions WHERE CompanyId = @ApexCompanyId AND PositionTitle = N'Chief Executive Officer')
    BEGIN
        INSERT INTO dbo.Positions (CompanyId, DepartmentId, PositionTitle, Description, ReportsTo, CreatedAt, UpdatedAt, HierarchyLevel, Responsibilities, ReportsToPositionId)
        VALUES (@ApexCompanyId, @ApexExecDeptId, N'Chief Executive Officer', N'Head of Apex Digital Labs', NULL, @Now, @Now, 1, N'Corporate strategy and executive oversight', NULL);
    END
    DECLARE @ApexCeoPosId INT = (SELECT TOP 1 PositionId FROM dbo.Positions WHERE CompanyId = @ApexCompanyId AND PositionTitle = N'Chief Executive Officer');

    IF NOT EXISTS (SELECT 1 FROM dbo.Positions WHERE CompanyId = @ApexCompanyId AND PositionTitle = N'Workspace Administrator')
    BEGIN
        INSERT INTO dbo.Positions (CompanyId, DepartmentId, PositionTitle, Description, ReportsTo, CreatedAt, UpdatedAt, HierarchyLevel, Responsibilities, ReportsToPositionId)
        VALUES (@ApexCompanyId, NULL, N'Workspace Administrator', N'Tenant security and billing administrator', NULL, @Now, @Now, 2, N'Access governance, billing and compliance', @ApexCeoPosId);
    END
    DECLARE @ApexAdminPosId INT = (SELECT TOP 1 PositionId FROM dbo.Positions WHERE CompanyId = @ApexCompanyId AND PositionTitle = N'Workspace Administrator');

    IF NOT EXISTS (SELECT 1 FROM dbo.Positions WHERE CompanyId = @ApexCompanyId AND PositionTitle = N'Engineering Manager')
    BEGIN
        INSERT INTO dbo.Positions (CompanyId, DepartmentId, PositionTitle, Description, ReportsTo, CreatedAt, UpdatedAt, HierarchyLevel, Responsibilities, ReportsToPositionId)
        VALUES (@ApexCompanyId, @ApexEngDeptId, N'Engineering Manager', N'Platform delivery lead', NULL, @Now, @Now, 2, N'Sprint planning, delivery quality and staffing', @ApexCeoPosId);
    END
    DECLARE @ApexMgrPosId INT = (SELECT TOP 1 PositionId FROM dbo.Positions WHERE CompanyId = @ApexCompanyId AND PositionTitle = N'Engineering Manager');

    IF NOT EXISTS (SELECT 1 FROM dbo.Positions WHERE CompanyId = @ApexCompanyId AND PositionTitle = N'Senior Software Engineer')
    BEGIN
        INSERT INTO dbo.Positions (CompanyId, DepartmentId, PositionTitle, Description, ReportsTo, CreatedAt, UpdatedAt, HierarchyLevel, Responsibilities, ReportsToPositionId)
        VALUES (@ApexCompanyId, @ApexEngDeptId, N'Senior Software Engineer', N'Core backend and cloud services developer', NULL, @Now, @Now, 3, N'Architecture implementation and peer code reviews', @ApexMgrPosId);
    END
    DECLARE @ApexDevPosId INT = (SELECT TOP 1 PositionId FROM dbo.Positions WHERE CompanyId = @ApexCompanyId AND PositionTitle = N'Senior Software Engineer');

    -- Apex Users (omit FullName computed column!)
    IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE Email = N'ceo@apexlabs.io')
    BEGIN
        INSERT INTO dbo.Users (CompanyId, DepartmentId, PositionId, Email, PasswordHash, FirstName, LastName, Phone, Role, IsActive, CreatedAt, UpdatedAt)
        VALUES (@ApexCompanyId, @ApexExecDeptId, @ApexCeoPosId, N'ceo@apexlabs.io', @DevPasswordHash, N'Nadia', N'Mansour', N'+1-415-555-0201', 4, 1, @Now, @Now);
    END
    DECLARE @ApexCeoUserId INT = (SELECT TOP 1 UserId FROM dbo.Users WHERE Email = N'ceo@apexlabs.io');

    IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE Email = N'admin@apexlabs.io')
    BEGIN
        INSERT INTO dbo.Users (CompanyId, DepartmentId, PositionId, Email, PasswordHash, FirstName, LastName, Phone, Role, IsActive, CreatedAt, UpdatedAt)
        VALUES (@ApexCompanyId, NULL, @ApexAdminPosId, N'admin@apexlabs.io', @DevPasswordHash, N'Tariq', N'Farouk', N'+1-415-555-0202', 5, 1, @Now, @Now);
    END

    IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE Email = N'manager@apexlabs.io')
    BEGIN
        INSERT INTO dbo.Users (CompanyId, DepartmentId, PositionId, Email, PasswordHash, FirstName, LastName, Phone, Role, IsActive, CreatedAt, UpdatedAt)
        VALUES (@ApexCompanyId, @ApexEngDeptId, @ApexMgrPosId, N'manager@apexlabs.io', @DevPasswordHash, N'Hana', N'Kareem', N'+1-415-555-0203', 2, 1, @Now, @Now);
    END
    DECLARE @ApexMgrUserId INT = (SELECT TOP 1 UserId FROM dbo.Users WHERE Email = N'manager@apexlabs.io');

    IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE Email = N'dev@apexlabs.io')
    BEGIN
        INSERT INTO dbo.Users (CompanyId, DepartmentId, PositionId, Email, PasswordHash, FirstName, LastName, Phone, Role, IsActive, CreatedAt, UpdatedAt)
        VALUES (@ApexCompanyId, @ApexEngDeptId, @ApexDevPosId, N'dev@apexlabs.io', @DevPasswordHash, N'Omar', N'Zaki', N'+1-415-555-0204', 0, 1, @Now, @Now);
    END
    DECLARE @ApexDevUserId INT = (SELECT TOP 1 UserId FROM dbo.Users WHERE Email = N'dev@apexlabs.io');

    -- Apex Projects
    IF NOT EXISTS (SELECT 1 FROM dbo.Projects WHERE CompanyId = @ApexCompanyId AND ProjectName = N'Ledger Gateway v2')
    BEGIN
        INSERT INTO dbo.Projects (CompanyId, ProjectName, Description, ManagerId, Status, StartDate, EndDate, CreatedAt, UpdatedAt)
        VALUES (@ApexCompanyId, N'Ledger Gateway v2', N'Idempotent payment ledger ingestion service for enterprise settlements.', @ApexMgrUserId, 1, DATEADD(DAY, -10, @Today), DATEADD(DAY, 45, @Today), @Now, @Now);
    END
    DECLARE @ApexProj1Id INT = (SELECT TOP 1 ProjectId FROM dbo.Projects WHERE CompanyId = @ApexCompanyId AND ProjectName = N'Ledger Gateway v2');

    IF NOT EXISTS (SELECT 1 FROM dbo.Projects WHERE CompanyId = @ApexCompanyId AND ProjectName = N'Zero-Trust Secrets Rollout')
    BEGIN
        INSERT INTO dbo.Projects (CompanyId, ProjectName, Description, ManagerId, Status, StartDate, EndDate, CreatedAt, UpdatedAt)
        VALUES (@ApexCompanyId, N'Zero-Trust Secrets Rollout', N'Rotate service keys and enforce automated key versioning.', @ApexCeoUserId, 1, DATEADD(DAY, -5, @Today), DATEADD(DAY, 30, @Today), @Now, @Now);
    END
    DECLARE @ApexProj2Id INT = (SELECT TOP 1 ProjectId FROM dbo.Projects WHERE CompanyId = @ApexCompanyId AND ProjectName = N'Zero-Trust Secrets Rollout');

    -- Apex Tasks & Subtasks
    IF NOT EXISTS (SELECT 1 FROM dbo.Tasks WHERE ProjectId = @ApexProj1Id AND TaskName = N'Implement Idempotency Key Store')
    BEGIN
        INSERT INTO dbo.Tasks (ProjectId, TaskName, Description, AssignedTo, CreatedBy, Status, Priority, CompletionPercentage, StartDate, DueDate, SubmitMethod, CreatedAt, UpdatedAt, DefinitionOfDone)
        VALUES (@ApexProj1Id, N'Implement Idempotency Key Store', N'Guarantee at-most-once webhook ledger posting under concurrent retries.', @ApexDevUserId, @ApexMgrUserId, 1, 2, 65, DATEADD(DAY, -7, @Today), DATEADD(DAY, 10, @Today), N'Git PR', @Now, @Now, N'100% concurrency integration tests green');
    END
    DECLARE @ApexTask1Id INT = (SELECT TOP 1 TaskId FROM dbo.Tasks WHERE ProjectId = @ApexProj1Id AND TaskName = N'Implement Idempotency Key Store');

    IF NOT EXISTS (SELECT 1 FROM dbo.Tasks WHERE ProjectId = @ApexProj1Id AND TaskName = N'Publish Settlement Reconciliation Export')
    BEGIN
        INSERT INTO dbo.Tasks (ProjectId, TaskName, Description, AssignedTo, CreatedBy, Status, Priority, CompletionPercentage, StartDate, DueDate, SubmitMethod, CreatedAt, UpdatedAt, DefinitionOfDone)
        VALUES (@ApexProj1Id, N'Publish Settlement Reconciliation Export', N'Produce signed CSV and JSON daily reconciliation reports.', @ApexDevUserId, @ApexMgrUserId, 0, 1, 0, @Today, DATEADD(DAY, 18, @Today), N'Dashboard Report', @Now, @Now, N'CSV formula-injection audit passed');
    END
    DECLARE @ApexTask2Id INT = (SELECT TOP 1 TaskId FROM dbo.Tasks WHERE ProjectId = @ApexProj1Id AND TaskName = N'Publish Settlement Reconciliation Export');

    IF NOT EXISTS (SELECT 1 FROM dbo.Tasks WHERE ProjectId = @ApexProj2Id AND TaskName = N'Configure AES-GCM Key Ring Rotation')
    BEGIN
        INSERT INTO dbo.Tasks (ProjectId, TaskName, Description, AssignedTo, CreatedBy, Status, Priority, CompletionPercentage, StartDate, DueDate, SubmitMethod, CreatedAt, UpdatedAt, DefinitionOfDone)
        VALUES (@ApexProj2Id, N'Configure AES-GCM Key Ring Rotation', N'Add dual-key decryption support for zero-downtime key rotation.', @ApexDevUserId, @ApexCeoUserId, 2, 3, 100, DATEADD(DAY, -5, @Today), DATEADD(DAY, 3, @Today), N'Security Review', @Now, @Now, N'Verified v1 -> v2 lazy re-encryption');
    END

    IF NOT EXISTS (SELECT 1 FROM dbo.Tasks WHERE ProjectId = @ApexProj2Id AND TaskName = N'Verify Tenant Isolation Integration Suite')
    BEGIN
        INSERT INTO dbo.Tasks (ProjectId, TaskName, Description, AssignedTo, CreatedBy, Status, Priority, CompletionPercentage, StartDate, DueDate, SubmitMethod, CreatedAt, UpdatedAt, DefinitionOfDone)
        VALUES (@ApexProj2Id, N'Verify Tenant Isolation Integration Suite', N'Confirm zero cross-tenant reads across all protected controllers.', @ApexMgrUserId, @ApexCeoUserId, 3, 2, 90, DATEADD(DAY, -3, @Today), DATEADD(DAY, 7, @Today), N'CI Evidence', @Now, @Now, N'All CI assertions green');
    END

    IF NOT EXISTS (SELECT 1 FROM dbo.TaskDependencies WHERE TaskId = @ApexTask2Id AND DependsOnTaskId = @ApexTask1Id)
    BEGIN
        INSERT INTO dbo.TaskDependencies (TaskId, DependsOnTaskId, DependencyType, CreatedAt)
        VALUES (@ApexTask2Id, @ApexTask1Id, 0, @Now);
    END

    IF NOT EXISTS (SELECT 1 FROM dbo.Subtasks WHERE TaskId = @ApexTask1Id AND SubtaskName = N'Add unique constraint on ExternalEventId')
    BEGIN
        INSERT INTO dbo.Subtasks (TaskId, SubtaskName, Description, Status, OrderIndex, CreatedAt, UpdatedAt)
        VALUES
            (@ApexTask1Id, N'Add unique constraint on ExternalEventId', N'Prevent duplicate webhook inserts cleanly.', 2, 1, @Now, @Now),
            (@ApexTask1Id, N'Write parallel stress test for retry storm', N'Verify 10 parallel retries commit once.', 1, 2, @Now, @Now);
    END

    -- 4. Platform Host & Dedicated Platform Owner (owner@tasktune.ai — isolated from customer companies)
    UPDATE dbo.Companies
    SET IsPlatformHost = 0,
        UpdatedAt = @Now
    WHERE CompanyId = @ApexCompanyId;

    DECLARE @PlatformHostId INT = (SELECT TOP 1 CompanyId FROM dbo.Companies WHERE CompanyName = N'TaskTune Platform Control Plane');
    IF @PlatformHostId IS NULL
    BEGIN
        INSERT INTO dbo.Companies (CompanyName, IndustryPrimary, IndustrySecondary, SettingsJson, CreatedAt, UpdatedAt, Status, SuspendedAt, AiSuspended, AiSuspensionReason, IsPlatformHost)
        VALUES (N'TaskTune Platform Control Plane', N'Platform Operations', N'SaaS Governance', N'{}', @Now, @Now, N'Active', NULL, 0, NULL, 1);
        SET @PlatformHostId = SCOPE_IDENTITY();
    END
    ELSE
    BEGIN
        UPDATE dbo.Companies
        SET Status = N'Active',
            SuspendedAt = NULL,
            IsPlatformHost = 1,
            UpdatedAt = @Now
        WHERE CompanyId = @PlatformHostId;
    END

    IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE Email = N'owner@tasktune.ai')
    BEGIN
        INSERT INTO dbo.Users (CompanyId, DepartmentId, PositionId, Email, PasswordHash, FirstName, LastName, Phone, Role, IsActive, CreatedAt, UpdatedAt)
        VALUES (@PlatformHostId, NULL, NULL, N'owner@tasktune.ai', @DevPasswordHash, N'Platform', N'Owner', N'+1-415-555-0001', 5, 1, @Now, @Now);
    END
    ELSE
    BEGIN
        UPDATE dbo.Users
        SET CompanyId = @PlatformHostId,
            PasswordHash = @DevPasswordHash,
            FirstName = N'Platform',
            LastName = N'Owner',
            Role = 5,
            IsActive = 1,
            UpdatedAt = @Now
        WHERE Email = N'owner@tasktune.ai';
    END

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
GO

#nullable enable
using Microsoft.EntityFrameworkCore;

namespace TaskTune.Infrastructure.Models;

public partial class TaskTuneDbContext
{
    public virtual DbSet<KnowledgeCollection> KnowledgeCollections { get; set; } = null!;
    public virtual DbSet<KnowledgeDocument> KnowledgeDocuments { get; set; } = null!;
    public virtual DbSet<KnowledgeChunk> KnowledgeChunks { get; set; } = null!;
    public virtual DbSet<KnowledgeCollectionAccess> KnowledgeCollectionAccesses { get; set; } = null!;
    public virtual DbSet<UserMfaSetting> UserMfaSettings { get; set; } = null!;
    public virtual DbSet<SecurityEvent> SecurityEvents { get; set; } = null!;
    public virtual DbSet<SecurityBlockedTarget> SecurityBlockedTargets { get; set; } = null!;
    public virtual DbSet<BillingRefund> BillingRefunds { get; set; } = null!;

    partial void OnModelCreatingPartial(ModelBuilder modelBuilder)
    {
        modelBuilder.HasSequence<long>("BillingInvoiceNumberSeq", "dbo")
            .StartsAt(10000)
            .IncrementsBy(1);

        modelBuilder.Entity<PlatformAuditLog>(entity =>
        {
            entity.ToTable("PlatformAuditLogs");
            entity.HasKey(e => e.AuditId);
            entity.Property(e => e.Action).IsRequired().HasMaxLength(100);
            entity.Property(e => e.TargetType).IsRequired().HasMaxLength(64);
            entity.Property(e => e.TargetId).HasMaxLength(100);
            entity.Property(e => e.Reason).HasMaxLength(1000);
            entity.Property(e => e.IpAddress).HasMaxLength(45);
            entity.HasIndex(e => new { e.TargetCompanyId, e.CreatedAt });
            entity.HasIndex(e => e.CreatedAt);
        });

        modelBuilder.Entity<TenantAiUsageReservation>(entity =>
        {
            entity.ToTable("TenantAiUsageReservations");
            entity.HasKey(e => e.ReservationId);
            entity.Property(e => e.AgentCode).IsRequired().HasMaxLength(64);
            entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
            entity.Property(e => e.IdempotencyKey).IsRequired().HasMaxLength(128);
            entity.Property(e => e.RowVersion).IsRowVersion();
            entity.HasIndex(e => new { e.CompanyId, e.IdempotencyKey }).IsUnique();
            entity.HasIndex(e => new { e.CompanyId, e.PeriodYearMonth, e.Status, e.ExpiresAt });
            entity.HasOne<Company>().WithMany().HasForeignKey(e => e.CompanyId).OnDelete(DeleteBehavior.NoAction);
            entity.HasOne<User>().WithMany().HasForeignKey(e => e.UserId).OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<AiProviderCostLedger>(entity =>
        {
            entity.ToTable("AiProviderCostLedger");
            entity.HasKey(e => e.LedgerId);
            entity.Property(e => e.AgentCode).IsRequired().HasMaxLength(64);
            entity.Property(e => e.Provider).IsRequired().HasMaxLength(40);
            entity.Property(e => e.Model).IsRequired().HasMaxLength(100);
            entity.Property(e => e.ErrorCode).HasMaxLength(100);
            entity.Property(e => e.ApiKeyId).HasMaxLength(64);
            entity.Property(e => e.ApiKeyLabel).HasMaxLength(120);
            entity.Property(e => e.ApiKeyMasked).HasMaxLength(40);
            entity.HasIndex(e => new { e.CompanyId, e.CreatedAt });
            entity.HasIndex(e => new { e.CompanyId, e.ApiKeyId, e.CreatedAt });
            entity.HasOne<Company>().WithMany().HasForeignKey(e => e.CompanyId).OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<BillingCustomer>(entity =>
        {
            entity.ToTable("BillingCustomers");
            entity.HasKey(e => e.BillingCustomerId);
            entity.Property(e => e.Provider).IsRequired().HasMaxLength(32);
            entity.Property(e => e.ExternalCustomerId).IsRequired().HasMaxLength(128);
            entity.Property(e => e.BillingEmail).IsRequired().HasMaxLength(255);
            entity.Property(e => e.CompanyLegalName).HasMaxLength(255);
            entity.Property(e => e.TaxId).HasMaxLength(100);
            entity.HasIndex(e => e.CompanyId).IsUnique();
            entity.HasOne<Company>().WithMany().HasForeignKey(e => e.CompanyId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<BillingCheckoutSession>(entity =>
        {
            entity.ToTable("BillingCheckoutSessions");
            entity.HasKey(e => e.CheckoutSessionId);
            entity.Property(e => e.BillingInterval).IsRequired().HasMaxLength(20);
            entity.Property(e => e.Provider).IsRequired().HasMaxLength(32);
            entity.Property(e => e.SessionToken).IsRequired().HasMaxLength(128);
            entity.Property(e => e.ExternalSessionId).IsRequired().HasMaxLength(128);
            entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
            entity.Property(e => e.Currency).IsRequired().HasMaxLength(10);
            entity.Property(e => e.CheckoutUrl).IsRequired().HasMaxLength(500);
            entity.HasIndex(e => e.SessionToken).IsUnique();
            entity.HasIndex(e => new { e.CompanyId, e.CreatedAt });
            entity.HasOne<Company>().WithMany().HasForeignKey(e => e.CompanyId).OnDelete(DeleteBehavior.NoAction);
            entity.HasOne<SubscriptionPlan>().WithMany().HasForeignKey(e => e.PlanId).OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<BillingWebhookEvent>(entity =>
        {
            entity.ToTable("BillingWebhookEvents");
            entity.HasKey(e => e.WebhookEventId);
            entity.Property(e => e.Provider).IsRequired().HasMaxLength(32);
            entity.Property(e => e.ExternalEventId).IsRequired().HasMaxLength(128);
            entity.Property(e => e.EventType).IsRequired().HasMaxLength(100);
            entity.Property(e => e.PayloadHash).IsRequired().HasMaxLength(64);
            entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
            entity.Property(e => e.ErrorMessage).HasMaxLength(1000);
            entity.HasIndex(e => new { e.Provider, e.ExternalEventId }).IsUnique();
        });

        modelBuilder.Entity<BillingInvoice>(entity =>
        {
            entity.ToTable("BillingInvoices");
            entity.HasKey(e => e.InvoiceId);
            entity.Property(e => e.InvoiceNumber).IsRequired().HasMaxLength(64);
            entity.Property(e => e.ExternalInvoiceId).HasMaxLength(128);
            entity.Property(e => e.ExternalPaymentIntentId).HasMaxLength(128);
            entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
            entity.Property(e => e.RefundedCents).HasDefaultValue(0);
            entity.Property(e => e.Currency).IsRequired().HasMaxLength(10);
            entity.Property(e => e.BillingInterval).IsRequired().HasMaxLength(20);
            entity.Property(e => e.PlanCode).IsRequired().HasMaxLength(64);
            entity.HasIndex(e => e.InvoiceNumber).IsUnique();
            entity.HasIndex(e => new { e.CompanyId, e.IssuedAt });
            entity.HasOne<Company>().WithMany().HasForeignKey(e => e.CompanyId).OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<BillingRefund>(entity =>
        {
            entity.ToTable("BillingRefunds");
            entity.HasKey(e => e.RefundId);
            entity.Property(e => e.Provider).IsRequired().HasMaxLength(32);
            entity.Property(e => e.ExternalRefundId).IsRequired().HasMaxLength(128);
            entity.Property(e => e.Currency).IsRequired().HasMaxLength(10);
            entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
            entity.Property(e => e.Reason).HasMaxLength(255);
            entity.HasIndex(e => new { e.Provider, e.ExternalRefundId }).IsUnique();
            entity.HasIndex(e => new { e.CompanyId, e.CreatedAt });
            entity.HasOne<Company>().WithMany().HasForeignKey(e => e.CompanyId).OnDelete(DeleteBehavior.NoAction);
            entity.HasOne<BillingInvoice>().WithMany().HasForeignKey(e => e.InvoiceId).OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<TenantOnboardingState>(entity =>
        {
            entity.ToTable("TenantOnboardingStates");
            entity.HasKey(e => e.CompanyId);
            entity.Property(e => e.CurrentStep).IsRequired().HasMaxLength(50);
            entity.HasOne<Company>().WithOne().HasForeignKey<TenantOnboardingState>(e => e.CompanyId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<TenantDataExportRequest>(entity =>
        {
            entity.ToTable("TenantDataExportRequests");
            entity.HasKey(e => e.ExportRequestId);
            entity.Property(e => e.Status).IsRequired().HasMaxLength(20);
            entity.Property(e => e.Format).IsRequired().HasMaxLength(16);
            entity.Property(e => e.Sha256Hex).HasMaxLength(64);
            entity.HasIndex(e => new { e.CompanyId, e.CreatedAt });
            entity.HasOne<Company>().WithMany().HasForeignKey(e => e.CompanyId).OnDelete(DeleteBehavior.NoAction);
            entity.HasOne<User>().WithMany().HasForeignKey(e => e.RequestedByUserId).OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<KnowledgeCollection>(entity =>
        {
            entity.ToTable("KnowledgeCollections");
            entity.HasKey(e => e.CollectionId);
            entity.Property(e => e.Name).IsRequired().HasMaxLength(160);
            entity.Property(e => e.Description).HasMaxLength(1000);
            entity.HasIndex(e => new { e.CompanyId, e.IsActive });
            entity.HasOne<Company>().WithMany().HasForeignKey(e => e.CompanyId).OnDelete(DeleteBehavior.NoAction);
            entity.HasOne<User>().WithMany().HasForeignKey(e => e.CreatedByUserId).OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<KnowledgeDocument>(entity =>
        {
            entity.ToTable("KnowledgeDocuments");
            entity.HasKey(e => e.DocumentId);
            entity.Property(e => e.FileName).IsRequired().HasMaxLength(260);
            entity.Property(e => e.ContentType).IsRequired().HasMaxLength(120);
            entity.Property(e => e.StorageProvider).IsRequired().HasMaxLength(32);
            entity.Property(e => e.StorageKey).IsRequired().HasMaxLength(500);
            entity.Property(e => e.Sha256Hex).IsRequired().HasMaxLength(64);
            entity.Property(e => e.Status).IsRequired().HasMaxLength(32);
            entity.Property(e => e.ErrorMessage).HasMaxLength(1000);
            entity.Property(e => e.EmbeddingProvider).HasMaxLength(40);
            entity.Property(e => e.EmbeddingModel).HasMaxLength(100);
            entity.HasIndex(e => new { e.CollectionId, e.CreatedAt });
            entity.HasOne(e => e.Collection).WithMany(c => c.Documents).HasForeignKey(e => e.CollectionId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<Company>().WithMany().HasForeignKey(e => e.CompanyId).OnDelete(DeleteBehavior.NoAction);
            entity.HasOne<User>().WithMany().HasForeignKey(e => e.UploadedByUserId).OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<KnowledgeChunk>(entity =>
        {
            entity.ToTable("KnowledgeChunks");
            entity.HasKey(e => e.ChunkId);
            entity.Property(e => e.PageLabel).HasMaxLength(64);
            entity.Property(e => e.Content).IsRequired();
            entity.Property(e => e.VectorId).IsRequired().HasMaxLength(64);
            entity.HasIndex(e => new { e.CompanyId, e.CollectionId, e.DocumentId });
            entity.HasOne(e => e.Document).WithMany(d => d.Chunks).HasForeignKey(e => e.DocumentId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<KnowledgeCollection>().WithMany().HasForeignKey(e => e.CollectionId).OnDelete(DeleteBehavior.NoAction);
            entity.HasOne<Company>().WithMany().HasForeignKey(e => e.CompanyId).OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<KnowledgeCollectionAccess>(entity =>
        {
            entity.ToTable("KnowledgeCollectionAccess");
            entity.HasKey(e => e.AccessId);
            entity.Property(e => e.GranteeType).IsRequired().HasMaxLength(24);
            entity.Property(e => e.Permission).IsRequired().HasMaxLength(16);
            entity.HasIndex(e => new { e.CompanyId, e.CollectionId, e.GranteeType, e.GranteeId });
            entity.HasOne(e => e.Collection).WithMany(c => c.AccessGrants).HasForeignKey(e => e.CollectionId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<Company>().WithMany().HasForeignKey(e => e.CompanyId).OnDelete(DeleteBehavior.NoAction);
            entity.HasOne<User>().WithMany().HasForeignKey(e => e.GrantedByUserId).OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<UserMfaSetting>(entity =>
        {
            entity.ToTable("UserMfaSettings");
            entity.HasKey(e => e.UserId);
            entity.Property(e => e.SecretProtected).IsRequired().HasMaxLength(512);
            entity.Property(e => e.RecoveryCodesHashesJson).IsRequired().HasMaxLength(2000);
            entity.HasOne<User>().WithOne().HasForeignKey<UserMfaSetting>(e => e.UserId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<Company>().WithMany().HasForeignKey(e => e.CompanyId).OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<SecurityEvent>(entity =>
        {
            entity.ToTable("SecurityEvents");
            entity.HasKey(e => e.SecurityEventId);
            entity.Property(e => e.EventType).IsRequired().HasMaxLength(64);
            entity.Property(e => e.Severity).IsRequired().HasMaxLength(16);
            entity.Property(e => e.IpAddress).HasMaxLength(45);
            entity.Property(e => e.UserAgent).HasMaxLength(500);
            entity.Property(e => e.RequestPath).HasMaxLength(260);
            entity.Property(e => e.ActionTaken).IsRequired().HasMaxLength(64);
            entity.Property(e => e.PrevHashHex).IsRequired().HasMaxLength(64);
            entity.Property(e => e.EventHashHex).IsRequired().HasMaxLength(64);
            entity.HasIndex(e => new { e.CompanyId, e.CreatedAt });
        });

        modelBuilder.Entity<SecurityBlockedTarget>(entity =>
        {
            entity.ToTable("SecurityBlockedTargets");
            entity.HasKey(e => e.BlockId);
            entity.Property(e => e.TargetType).IsRequired().HasMaxLength(16);
            entity.Property(e => e.TargetValue).IsRequired().HasMaxLength(128);
            entity.Property(e => e.Reason).IsRequired().HasMaxLength(500);
            entity.Property(e => e.Source).IsRequired().HasMaxLength(32);
            entity.Property(e => e.CloudflareRuleId).HasMaxLength(128);
            entity.HasIndex(e => new { e.TargetType, e.TargetValue, e.ExpiresAt });
        });

        // Fail-closed tenant isolation filters for every new tenant-owned entity.
        modelBuilder.Entity<TenantAiUsageReservation>().HasQueryFilter(e => TenantIdOrDefault > 0 && e.CompanyId == TenantIdOrDefault);
        modelBuilder.Entity<AiProviderCostLedger>().HasQueryFilter(e => TenantIdOrDefault > 0 && e.CompanyId == TenantIdOrDefault);
        modelBuilder.Entity<BillingCustomer>().HasQueryFilter(e => TenantIdOrDefault > 0 && e.CompanyId == TenantIdOrDefault);
        modelBuilder.Entity<BillingCheckoutSession>().HasQueryFilter(e => TenantIdOrDefault > 0 && e.CompanyId == TenantIdOrDefault);
        modelBuilder.Entity<BillingInvoice>().HasQueryFilter(e => TenantIdOrDefault > 0 && e.CompanyId == TenantIdOrDefault);
        modelBuilder.Entity<BillingRefund>().HasQueryFilter(e => TenantIdOrDefault > 0 && e.CompanyId == TenantIdOrDefault);
        modelBuilder.Entity<TenantOnboardingState>().HasQueryFilter(e => TenantIdOrDefault > 0 && e.CompanyId == TenantIdOrDefault);
        modelBuilder.Entity<TenantDataExportRequest>().HasQueryFilter(e => TenantIdOrDefault > 0 && e.CompanyId == TenantIdOrDefault);
        modelBuilder.Entity<KnowledgeCollection>().HasQueryFilter(e => TenantIdOrDefault > 0 && e.CompanyId == TenantIdOrDefault);
        modelBuilder.Entity<KnowledgeDocument>().HasQueryFilter(e => TenantIdOrDefault > 0 && e.CompanyId == TenantIdOrDefault);
        modelBuilder.Entity<KnowledgeChunk>().HasQueryFilter(e => TenantIdOrDefault > 0 && e.CompanyId == TenantIdOrDefault);
        modelBuilder.Entity<KnowledgeCollectionAccess>().HasQueryFilter(e => TenantIdOrDefault > 0 && e.CompanyId == TenantIdOrDefault);
        modelBuilder.Entity<UserMfaSetting>().HasQueryFilter(e => TenantIdOrDefault > 0 && e.CompanyId == TenantIdOrDefault);

        OnModelCreatingHrPartial(modelBuilder);
    }
}

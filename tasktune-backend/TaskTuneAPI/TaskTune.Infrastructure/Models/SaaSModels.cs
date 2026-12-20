#nullable enable
using System;

namespace TaskTune.Infrastructure.Models;

/// <summary>
/// Platform-operator audit ledger covering tenant provisioning, AI kill switches,
/// subscription plan changes, and cross-tenant governance actions.
/// </summary>
public sealed class PlatformAuditLog
{
    public long AuditId { get; set; }
    public int ActorUserId { get; set; }
    public int? TargetCompanyId { get; set; }
    public string Action { get; set; } = string.Empty;
    public string TargetType { get; set; } = string.Empty;
    public string? TargetId { get; set; }
    public string? Reason { get; set; }
    public string? MetadataJson { get; set; }
    public string? IpAddress { get; set; }
    public DateTime CreatedAt { get; set; }
}

/// <summary>
/// Atomic AI token quota reservation record preventing concurrent overspend.
/// </summary>
public sealed class TenantAiUsageReservation
{
    public long ReservationId { get; set; }
    public int CompanyId { get; set; }
    public int UserId { get; set; }
    public string AgentCode { get; set; } = string.Empty;
    public long ReservedTokens { get; set; }
    public long? SettledTokens { get; set; }
    public string Status { get; set; } = "Reserved";
    public string IdempotencyKey { get; set; } = string.Empty;
    public int PeriodYearMonth { get; set; }
    public DateTime ExpiresAt { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? SettledAt { get; set; }
    public byte[] RowVersion { get; set; } = [];
}

/// <summary>
/// Detailed provider invocation & estimated cost ledger per tenant and agent call.
/// </summary>
public sealed class AiProviderCostLedger
{
    public long LedgerId { get; set; }
    public int CompanyId { get; set; }
    public int? UserId { get; set; }
    public string AgentCode { get; set; } = string.Empty;
    public string Provider { get; set; } = string.Empty;
    public string Model { get; set; } = string.Empty;
    public long? InputTokens { get; set; }
    public long? OutputTokens { get; set; }
    public long? TotalTokens { get; set; }
    public long? EstimatedCostMicrosUsd { get; set; }
    public int? LatencyMs { get; set; }
    public bool Succeeded { get; set; }
    public string? ErrorCode { get; set; }
    public string? ApiKeyId { get; set; }
    public string? ApiKeyLabel { get; set; }
    public string? ApiKeyMasked { get; set; }
    public DateTime CreatedAt { get; set; }
}

public sealed class BillingCustomer
{
    public int BillingCustomerId { get; set; }
    public int CompanyId { get; set; }
    public string Provider { get; set; } = "sandbox";
    public string ExternalCustomerId { get; set; } = string.Empty;
    public string BillingEmail { get; set; } = string.Empty;
    public string? CompanyLegalName { get; set; }
    public string? TaxId { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

public sealed class BillingCheckoutSession
{
    public long CheckoutSessionId { get; set; }
    public int CompanyId { get; set; }
    public int RequestedByUserId { get; set; }
    public int PlanId { get; set; }
    public string BillingInterval { get; set; } = "monthly";
    public string Provider { get; set; } = "sandbox";
    public string SessionToken { get; set; } = string.Empty;
    public string ExternalSessionId { get; set; } = string.Empty;
    public string Status { get; set; } = "Pending";
    public int AmountCents { get; set; }
    public string Currency { get; set; } = "USD";
    public string CheckoutUrl { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; }
    public DateTime? CompletedAt { get; set; }
    public DateTime ExpiresAt { get; set; }
}

public sealed class BillingWebhookEvent
{
    public long WebhookEventId { get; set; }
    public string Provider { get; set; } = "sandbox";
    public string ExternalEventId { get; set; } = string.Empty;
    public string EventType { get; set; } = string.Empty;
    public int? CompanyId { get; set; }
    public string PayloadHash { get; set; } = string.Empty;
    public string? RawPayloadJson { get; set; }
    public string Status { get; set; } = "Processed";
    public string? ErrorMessage { get; set; }
    public DateTime ReceivedAt { get; set; }
    public DateTime? ProcessedAt { get; set; }
}

public sealed class BillingInvoice
{
    public long InvoiceId { get; set; }
    public int CompanyId { get; set; }
    public int? SubscriptionId { get; set; }
    public string InvoiceNumber { get; set; } = string.Empty;
    public string? ExternalInvoiceId { get; set; }
    public string? ExternalPaymentIntentId { get; set; }
    public string Status { get; set; } = "Paid";
    public int AmountCents { get; set; }
    public int RefundedCents { get; set; }
    public string Currency { get; set; } = "USD";
    public string BillingInterval { get; set; } = "monthly";
    public string PlanCode { get; set; } = string.Empty;
    public DateTime PeriodStart { get; set; }
    public DateTime PeriodEnd { get; set; }
    public DateTime IssuedAt { get; set; }
    public DateTime? PaidAt { get; set; }
    public DateTime? RefundedAt { get; set; }
}

public sealed class BillingRefund
{
    public long RefundId { get; set; }
    public int CompanyId { get; set; }
    public long InvoiceId { get; set; }
    public string Provider { get; set; } = "sandbox";
    public string ExternalRefundId { get; set; } = string.Empty;
    public int AmountCents { get; set; }
    public string Currency { get; set; } = "USD";
    public string Status { get; set; } = "Succeeded";
    public string? Reason { get; set; }
    public DateTime CreatedAt { get; set; }
}

public sealed class TenantOnboardingState
{
    public int CompanyId { get; set; }
    public string CurrentStep { get; set; } = "profile";
    public bool CompanyProfileCompleted { get; set; }
    public bool DepartmentsSeeded { get; set; }
    public bool TeamInvited { get; set; }
    public bool FirstProjectCreated { get; set; }
    public bool AiConfigured { get; set; }
    public DateTime? CompletedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

public sealed class TenantDataExportRequest
{
    public long ExportRequestId { get; set; }
    public int CompanyId { get; set; }
    public int RequestedByUserId { get; set; }
    public string Status { get; set; } = "Completed";
    public string Format { get; set; } = "zip";
    public long? FileSizeBytes { get; set; }
    public string? Sha256Hex { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? CompletedAt { get; set; }
}

public sealed class KnowledgeCollection
{
    public int CollectionId { get; set; }
    public int CompanyId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public int CreatedByUserId { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public List<KnowledgeDocument> Documents { get; set; } = new();
    public List<KnowledgeCollectionAccess> AccessGrants { get; set; } = new();
}

public sealed class KnowledgeDocument
{
    public int DocumentId { get; set; }
    public int CompanyId { get; set; }
    public int CollectionId { get; set; }
    public int UploadedByUserId { get; set; }
    public string FileName { get; set; } = string.Empty;
    public string ContentType { get; set; } = string.Empty;
    public long SizeBytes { get; set; }
    public string StorageProvider { get; set; } = "local";
    public string StorageKey { get; set; } = string.Empty;
    public string Sha256Hex { get; set; } = string.Empty;
    public string Status { get; set; } = "Ready";
    public string? ErrorMessage { get; set; }
    public int PageCount { get; set; } = 1;
    public int ChunkCount { get; set; }
    public string? EmbeddingProvider { get; set; }
    public string? EmbeddingModel { get; set; }
    public DateTime CreatedAt { get; set; }
    public KnowledgeCollection Collection { get; set; } = null!;
    public List<KnowledgeChunk> Chunks { get; set; } = new();
}

public sealed class KnowledgeChunk
{
    public long ChunkId { get; set; }
    public int CompanyId { get; set; }
    public int CollectionId { get; set; }
    public int DocumentId { get; set; }
    public int ChunkIndex { get; set; }
    public string? PageLabel { get; set; }
    public string Content { get; set; } = string.Empty;
    public int TokenCount { get; set; }
    public string VectorId { get; set; } = string.Empty;
    public int EmbeddingDimensions { get; set; }
    public byte[]? EmbeddingBinary { get; set; }
    public DateTime CreatedAt { get; set; }
    public KnowledgeDocument Document { get; set; } = null!;
}

public sealed class KnowledgeCollectionAccess
{
    public int AccessId { get; set; }
    public int CompanyId { get; set; }
    public int CollectionId { get; set; }
    public string GranteeType { get; set; } = "Role";
    public int GranteeId { get; set; }
    public string Permission { get; set; } = "Read";
    public int GrantedByUserId { get; set; }
    public DateTime CreatedAt { get; set; }
    public KnowledgeCollection Collection { get; set; } = null!;
}

public sealed class UserMfaSetting
{
    public int UserId { get; set; }
    public int CompanyId { get; set; }
    public string SecretProtected { get; set; } = string.Empty;
    public string RecoveryCodesHashesJson { get; set; } = "[]";
    public bool IsEnabled { get; set; }
    public DateTime? EnabledAt { get; set; }
    public DateTime? LastVerifiedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

public sealed class SecurityEvent
{
    public long SecurityEventId { get; set; }
    public int? CompanyId { get; set; }
    public int? UserId { get; set; }
    public string EventType { get; set; } = string.Empty;
    public string Severity { get; set; } = "Info";
    public string? IpAddress { get; set; }
    public string? UserAgent { get; set; }
    public string? RequestPath { get; set; }
    public string ActionTaken { get; set; } = string.Empty;
    public string? DetailsJson { get; set; }
    public string PrevHashHex { get; set; } = string.Empty;
    public string EventHashHex { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; }
}

public sealed class SecurityBlockedTarget
{
    public long BlockId { get; set; }
    public int? CompanyId { get; set; }
    public string TargetType { get; set; } = "IP";
    public string TargetValue { get; set; } = string.Empty;
    public string Reason { get; set; } = string.Empty;
    public string Source { get; set; } = "ThreatGuard";
    public int HitCount { get; set; } = 1;
    public string? CloudflareRuleId { get; set; }
    public DateTime BlockedAt { get; set; }
    public DateTime ExpiresAt { get; set; }
    public DateTime? UnblockedAt { get; set; }
    public int? UnblockedByUserId { get; set; }
}

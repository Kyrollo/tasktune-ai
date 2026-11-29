using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Support.Security;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/security")]
[Authorize]
public class SecurityCenterController : BaseApiController
{
    private readonly TaskTuneDbContext _db;
    private readonly ThreatGuardService _threatGuard;
    private readonly MembershipValidationCache? _membershipCache;

    public SecurityCenterController(
        TaskTuneDbContext db,
        ThreatGuardService threatGuard,
        MembershipValidationCache? membershipCache = null)
    {
        _db = db;
        _threatGuard = threatGuard;
        _membershipCache = membershipCache;
    }

    private bool IsSecurityAdmin()
    {
        var role = GetCurrentRole();
        return string.Equals(role, "Admin", StringComparison.OrdinalIgnoreCase) ||
               string.Equals(role, "CEO", StringComparison.OrdinalIgnoreCase) ||
               User.HasClaim("platform_admin", "true");
    }

    [HttpGet("overview")]
    public async Task<IActionResult> GetOverview(CancellationToken cancellationToken)
    {
        if (!IsSecurityAdmin()) return Forbid();
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var isPlatform = User.HasClaim("platform_admin", "true");
        var now = DateTime.UtcNow;
        var since24h = now.AddHours(-24);

        var eventsQuery = _db.SecurityEvents.AsNoTracking()
            .Where(e => e.CompanyId == companyId.Value || (isPlatform && e.CompanyId == null));

        var totalEvents = await eventsQuery.CountAsync(cancellationToken);
        var critical24h = await eventsQuery.CountAsync(e => e.CreatedAt >= since24h && e.Severity == "Critical", cancellationToken);
        var high24h = await eventsQuery.CountAsync(e => e.CreatedAt >= since24h && e.Severity == "High", cancellationToken);

        var activeBlocks = await _db.SecurityBlockedTargets.AsNoTracking()
            .Where(b => b.UnblockedAt == null && b.ExpiresAt > now &&
                        (b.CompanyId == companyId.Value || (isPlatform && b.CompanyId == null)))
            .OrderByDescending(b => b.BlockedAt)
            .Select(b => new
            {
                b.BlockId,
                b.TargetType,
                b.TargetValue,
                b.Reason,
                b.Source,
                b.HitCount,
                b.CloudflareRuleId,
                b.BlockedAt,
                b.ExpiresAt
            })
            .Take(100)
            .ToListAsync(cancellationToken);

        var mfaAdopted = await _db.UserMfaSettings
            .Where(m => m.CompanyId == companyId.Value && m.IsEnabled)
            .CountAsync(cancellationToken);
        var activeUsers = await _db.Users
            .Where(u => u.CompanyId == companyId.Value && u.IsActive)
            .CountAsync(cancellationToken);
        var activeSessionCount = await _db.UserSessions.IgnoreQueryFilters()
            .Where(s => s.User.CompanyId == companyId.Value && s.RevokedAt == null && s.ConsumedAt == null && s.ExpiresAt > now)
            .CountAsync(cancellationToken);

        var chain = await SecurityEventLogger.VerifyChainIntegrityAsync(_db, cancellationToken);

        return Ok(new
        {
            totalEvents,
            critical24h,
            high24h,
            activeBlocksCount = activeBlocks.Count,
            activeBlocks,
            mfaAdoptedUsers = mfaAdopted,
            totalActiveUsers = activeUsers,
            activeSessionCount,
            chainIntegrity = chain
        });
    }

    [HttpGet("events")]
    public async Task<IActionResult> GetEvents(
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50,
        [FromQuery] string? severity = null,
        CancellationToken cancellationToken = default)
    {
        if (!IsSecurityAdmin()) return Forbid();
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var isPlatform = User.HasClaim("platform_admin", "true");
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 100);

        var query = _db.SecurityEvents.AsNoTracking()
            .Where(e => e.CompanyId == companyId.Value || (isPlatform && e.CompanyId == null));

        if (!string.IsNullOrWhiteSpace(severity))
        {
            var sev = severity.Trim();
            query = query.Where(e => e.Severity == sev);
        }

        var totalCount = await query.CountAsync(cancellationToken);
        var items = await query
            .OrderByDescending(e => e.SecurityEventId)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(e => new
            {
                e.SecurityEventId,
                e.CompanyId,
                e.UserId,
                e.EventType,
                e.Severity,
                e.IpAddress,
                e.UserAgent,
                e.RequestPath,
                e.ActionTaken,
                e.DetailsJson,
                e.PrevHashHex,
                e.EventHashHex,
                e.CreatedAt
            })
            .ToListAsync(cancellationToken);

        return Ok(new { items, totalCount, page, pageSize });
    }

    [HttpPost("blocks")]
    public async Task<IActionResult> BlockTarget([FromBody] ManualBlockRequest request, CancellationToken cancellationToken)
    {
        if (!IsSecurityAdmin()) return Forbid();
        var companyId = GetCurrentCompanyId();
        var userId = GetCurrentUserId();
        if (companyId == null || userId == null) return Unauthorized();

        var ip = (request.TargetValue ?? string.Empty).Trim();
        var reason = (request.Reason ?? "Manual security block").Trim();
        if (string.IsNullOrWhiteSpace(ip) || ip.Length > 120)
            return BadRequest(new { message = "A valid IP address or target value is required." });
        if (string.IsNullOrWhiteSpace(reason))
            return BadRequest(new { message = "Block reason is required." });

        var minutes = Math.Clamp(request.DurationMinutes ?? 60, 1, 60 * 24 * 30);
        var block = await _threatGuard.BlockIpAsync(
            _db,
            companyId: companyId.Value,
            ipAddress: ip,
            reason: reason,
            source: "ManualAdmin",
            duration: TimeSpan.FromMinutes(minutes),
            eventType: "ManualIpBlock",
            severity: "High",
            userAgent: Request.Headers.UserAgent.ToString(),
            path: "/api/security/blocks",
            cancellationToken: cancellationToken);

        return StatusCode(201, new
        {
            block.BlockId,
            block.TargetType,
            block.TargetValue,
            block.Reason,
            block.Source,
            block.ExpiresAt
        });
    }

    [HttpDelete("blocks/{blockId:long}")]
    public async Task<IActionResult> UnblockTarget(long blockId, CancellationToken cancellationToken)
    {
        if (!IsSecurityAdmin()) return Forbid();
        var companyId = GetCurrentCompanyId();
        var userId = GetCurrentUserId();
        if (companyId == null || userId == null) return Unauthorized();

        var isPlatform = User.HasClaim("platform_admin", "true");
        var block = await _db.SecurityBlockedTargets
            .FirstOrDefaultAsync(b => b.BlockId == blockId && b.UnblockedAt == null &&
                                      (b.CompanyId == companyId.Value || (isPlatform && b.CompanyId == null)), cancellationToken);
        if (block == null) return NotFound();

        await _threatGuard.UnblockAsync(_db, block, userId.Value, cancellationToken);
        return NoContent();
    }

    [HttpPost("verify-chain")]
    public async Task<IActionResult> VerifyChain(CancellationToken cancellationToken)
    {
        if (!IsSecurityAdmin()) return Forbid();
        var result = await SecurityEventLogger.VerifyChainIntegrityAsync(_db, cancellationToken);
        return Ok(result);
    }

    [HttpGet("tenant-sessions")]
    public async Task<IActionResult> GetTenantSessions(CancellationToken cancellationToken)
    {
        if (!IsSecurityAdmin()) return Forbid();
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var now = DateTime.UtcNow;
        var sessions = await _db.UserSessions.IgnoreQueryFilters()
            .Where(s => s.User.CompanyId == companyId.Value &&
                        s.RevokedAt == null &&
                        s.ConsumedAt == null &&
                        s.ExpiresAt > now)
            .OrderByDescending(s => s.CreatedAt)
            .Take(100)
            .Select(s => new
            {
                s.SessionId,
                s.UserId,
                UserName = s.User.FullName ?? (s.User.FirstName + " " + s.User.LastName),
                UserEmail = s.User.Email,
                s.IpAddress,
                s.UserAgent,
                s.CreatedAt,
                s.ExpiresAt
            })
            .ToListAsync(cancellationToken);

        return Ok(new { items = sessions });
    }

    [HttpDelete("tenant-sessions/{sessionId:guid}")]
    public async Task<IActionResult> RevokeTenantSession(Guid sessionId, CancellationToken cancellationToken)
    {
        if (!IsSecurityAdmin()) return Forbid();
        var companyId = GetCurrentCompanyId();
        var actorId = GetCurrentUserId();
        if (companyId == null || actorId == null) return Unauthorized();

        var target = await _db.UserSessions.IgnoreQueryFilters()
            .Where(s => s.SessionId == sessionId && s.User.CompanyId == companyId.Value)
            .FirstOrDefaultAsync(cancellationToken);
        if (target == null) return NotFound();

        var family = await _db.UserSessions.IgnoreQueryFilters()
            .Where(s => s.UserId == target.UserId && s.FamilyId == target.FamilyId && s.RevokedAt == null)
            .ToListAsync(cancellationToken);

        var now = DateTime.UtcNow;
        foreach (var item in family)
        {
            item.RevokedAt = now;
            _membershipCache?.InvalidateSession(item.SessionId);
        }
        await _db.SaveChangesAsync(cancellationToken);

        await SecurityEventLogger.AppendAsync(
            _db, companyId.Value, actorId.Value,
            "AdminRevokedUserSession", "Info",
            HttpContext.Connection.RemoteIpAddress?.ToString(),
            Request.Headers.UserAgent.ToString(),
            $"/api/security/tenant-sessions/{sessionId}",
            "RevokedSessionFamily",
            new { targetUserId = target.UserId, sessionId },
            cancellationToken);

        return NoContent();
    }
}

public sealed record ManualBlockRequest(string TargetValue, string? Reason, int? DurationMinutes);

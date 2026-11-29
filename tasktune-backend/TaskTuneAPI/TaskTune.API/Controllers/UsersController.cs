using System.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using TaskTune.Application.DTOs.Users;
using TaskTune.API.Support;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class UsersController : BaseApiController
{
    private readonly TaskTuneDbContext _db;
    private readonly AccountSecurityWorkflowService _accountWorkflow;
    private readonly TenantSeatCapacityService _seatCapacity;
    private readonly MembershipValidationCache? _membershipCache;

    public UsersController(
        TaskTuneDbContext db,
        AccountSecurityWorkflowService accountWorkflow,
        TenantSeatCapacityService seatCapacity,
        MembershipValidationCache? membershipCache = null)
    {
        _db = db;
        _accountWorkflow = accountWorkflow;
        _seatCapacity = seatCapacity;
        _membershipCache = membershipCache;
    }

    [HttpGet]
    [Authorize(Roles = "Admin,CEO,HR")]
    public async Task<IActionResult> GetUsers(
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 25,
        [FromQuery] bool includeInactive = false)
    {
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 100);
        var query = includeInactive ? _db.Users.AsQueryable() : _db.Users.Where(u => u.IsActive);
        var total = await query.CountAsync();
        var items = await query.OrderBy(u => u.UserId)
            .Include(u => u.Department).Include(u => u.Position)
            .Skip((page - 1) * pageSize).Take(pageSize)
            .Select(u => new
            {
                u.UserId, u.FirstName, u.LastName,
                FullName = u.FullName ?? (u.FirstName + " " + u.LastName),
                u.Email, u.Phone, u.Role, u.IsActive, u.DepartmentId,
                DepartmentName = u.Department != null ? u.Department.DepartmentName : null,
                u.PositionId, PositionTitle = u.Position != null ? u.Position.PositionTitle : null
            }).ToListAsync();
        return Ok(new { items, totalCount = total });
    }

    [HttpGet("assignable")]
    [Authorize(Roles = "Admin,CEO,Manager,Supervisor")]
    public async Task<IActionResult> GetAssignableUsers()
    {
        var items = await _db.Users
            .AsNoTracking()
            .Where(u => u.IsActive)
            .Include(u => u.Department)
            .Include(u => u.Position)
            .OrderBy(u => u.FirstName)
            .ThenBy(u => u.LastName)
            .Select(u => new
            {
                u.UserId,
                u.FirstName,
                u.LastName,
                FullName = u.FullName ?? (u.FirstName + " " + u.LastName),
                u.Email,
                u.Role,
                u.DepartmentId,
                DepartmentName = u.Department != null ? u.Department.DepartmentName : null,
                PositionTitle = u.Position != null ? u.Position.PositionTitle : null
            })
            .ToListAsync();

        return Ok(new { items });
    }

    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetUser(int id)
    {
        var currentUserId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (currentUserId == null || companyId == null) return Unauthorized();

        var user = await _db.Users.Include(u => u.Department).Include(u => u.Position)
            .FirstOrDefaultAsync(u => u.UserId == id);
        if (user == null) return NotFound();

        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var manager = await (
            from line in _db.EmployeeReportingLines.AsNoTracking()
            join person in _db.Users.AsNoTracking() on line.ManagerUserId equals person.UserId
            where line.CompanyId == companyId.Value &&
                  line.EmployeeUserId == id &&
                  line.IsPrimary &&
                  line.RelationshipType == "line" &&
                  line.EffectiveFrom <= today &&
                  (!line.EffectiveTo.HasValue || line.EffectiveTo >= today) &&
                  person.CompanyId == companyId.Value &&
                  person.IsActive
            select new
            {
                ReportingLineId = line.ReportingLineId,
                UserId = person.UserId,
                FullName = person.FullName ?? (person.FirstName + " " + person.LastName),
                Position = person.Position != null ? person.Position.PositionTitle : null
            })
            .FirstOrDefaultAsync();

        var directReports = await (
            from line in _db.EmployeeReportingLines.AsNoTracking()
            join person in _db.Users.AsNoTracking() on line.EmployeeUserId equals person.UserId
            where line.CompanyId == companyId.Value &&
                  line.ManagerUserId == id &&
                  line.IsPrimary &&
                  line.RelationshipType == "line" &&
                  line.EffectiveFrom <= today &&
                  (!line.EffectiveTo.HasValue || line.EffectiveTo >= today) &&
                  person.CompanyId == companyId.Value &&
                  person.IsActive
            orderby person.LastName, person.FirstName
            select new
            {
                UserId = person.UserId,
                FullName = person.FullName ?? (person.FirstName + " " + person.LastName),
                Position = person.Position != null ? person.Position.PositionTitle : null,
                Department = person.Department != null ? person.Department.DepartmentName : null
            })
            .ToListAsync();

        var isSelfOrPrivileged = id == currentUserId.Value ||
            new[] { "Admin", "CEO", "HR" }.Contains(GetCurrentRole(), StringComparer.OrdinalIgnoreCase);

        if (!isSelfOrPrivileged)
        {
            return Ok(new
            {
                user.UserId,
                user.FirstName,
                user.LastName,
                FullName = user.FullName ?? (user.FirstName + " " + user.LastName),
                user.Role,
                user.IsActive,
                Status = user.IsActive ? "Active" : "Inactive",
                Department = user.Department?.DepartmentName,
                Position = user.Position?.PositionTitle,
                user.DepartmentId,
                user.PositionId,
                Manager = manager,
                DirectReports = directReports,
                DirectReportCount = directReports.Count
            });
        }

        return Ok(new
        {
            user.UserId, user.FirstName, user.LastName,
            FullName = user.FullName ?? (user.FirstName + " " + user.LastName),
            user.Email, user.Phone, user.Role, user.IsActive,
            Status = user.IsActive ? "Active" : "Inactive",
            Department = user.Department?.DepartmentName,
            Position = user.Position?.PositionTitle,
            user.DepartmentId,
            user.PositionId,
            Manager = manager,
            DirectReports = directReports,
            DirectReportCount = directReports.Count
        });
    }

    [HttpPost]
    [Authorize(Roles = "Admin")]
    public async Task<IActionResult> CreateUser([FromBody] CreateUserDto dto)
    {
        var actorId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (actorId == null || companyId == null) return Unauthorized();
        if (dto.Role > 5) return BadRequest(new { message = "Invalid role." });
        if (string.IsNullOrWhiteSpace(dto.Email) || string.IsNullOrWhiteSpace(dto.Password) ||
            dto.Password.Length < 12 || string.IsNullOrWhiteSpace(dto.FirstName) ||
            string.IsNullOrWhiteSpace(dto.LastName))
            return BadRequest(new { message = "Email, names and a password of at least 12 characters are required." });

        var normalizedEmail = dto.Email.Trim().ToLowerInvariant();
        if (await _db.Users.IgnoreQueryFilters().AnyAsync(u => u.Email.ToLower() == normalizedEmail))
            return Conflict(new { message = "Email already exists." });

        if (!await ReferencesBelongToTenantAsync(companyId.Value, dto.DepartmentId, dto.PositionId))
            return BadRequest(new { message = "Department and position must belong to your company and match." });

        var user = new User
        {
            CompanyId = companyId.Value,
            Email = normalizedEmail,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(dto.Password),
            FirstName = dto.FirstName.Trim(),
            LastName = dto.LastName.Trim(),
            Role = dto.Role,
            DepartmentId = dto.DepartmentId,
            PositionId = dto.PositionId,
            Phone = dto.Phone,
            IsActive = true,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };
        var relational = _db.Database.IsRelational();
        await using var transaction = relational
            ? await _db.Database.BeginTransactionAsync(IsolationLevel.Serializable)
            : null;
        try
        {
            var capacity = await _seatCapacity.CheckAndLockAsync(companyId.Value);
            if (capacity.Result != TenantSeatCapacityResult.Allowed)
            {
                if (transaction != null)
                    await transaction.RollbackAsync();
                var statusCode = capacity.Result == TenantSeatCapacityResult.LimitReached
                    ? StatusCodes.Status409Conflict
                    : StatusCodes.Status403Forbidden;
                return StatusCode(statusCode, new
                {
                    code = "tenant_seat_capacity",
                    message = TenantSeatCapacityService.GetErrorMessage(capacity),
                    capacity.ActiveUsers,
                    capacity.PendingInvitations,
                    capacity.SeatsReserved,
                    capacity.MaxUsers
                });
            }

            _db.Users.Add(user);
            await _db.SaveChangesAsync();
            if (transaction != null)
                await transaction.CommitAsync();
        }
        catch
        {
            if (transaction != null)
                await transaction.RollbackAsync();
            throw;
        }

        await AuditLogWriter.WriteAsync(_db, HttpContext, actorId, action: "CREATE",
            resourceType: "User", resourceId: user.UserId,
            after: new { user.UserId, user.Email, user.Role, user.DepartmentId, user.PositionId });

        return CreatedAtAction(nameof(GetUser), new { id = user.UserId },
            new { user.UserId, user.Email, user.Role });
    }

    [HttpPut("{id:int}")]
    [Authorize(Roles = "Admin,CEO,HR")]
    public async Task<IActionResult> UpdateUser(int id, [FromBody] UpdateUserDto dto)
    {
        var actorId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (actorId == null || companyId == null) return Unauthorized();
        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == id);
        if (user == null) return NotFound();

        var actorRole = GetCurrentRole();
        if (string.Equals(actorRole, "HR", StringComparison.OrdinalIgnoreCase) && user.Role >= 4)
            return Forbid();

        if (string.IsNullOrWhiteSpace(dto.FirstName) || string.IsNullOrWhiteSpace(dto.LastName))
            return BadRequest(new { message = "First name and last name are required." });
        if (!await ReferencesBelongToTenantAsync(companyId.Value, dto.DepartmentId, dto.PositionId))
            return BadRequest(new { message = "Department and position must belong to your company and match." });

        var before = new { user.FirstName, user.LastName, user.Phone, user.DepartmentId, user.PositionId };
        user.FirstName = dto.FirstName.Trim();
        user.LastName = dto.LastName.Trim();
        user.Phone = dto.Phone;
        user.DepartmentId = dto.DepartmentId;
        user.PositionId = dto.PositionId;
        user.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        await AuditLogWriter.WriteAsync(_db, HttpContext, actorId, action: "UPDATE",
            resourceType: "User", resourceId: user.UserId, before: before,
            after: new { user.FirstName, user.LastName, user.Phone, user.DepartmentId, user.PositionId });

        return Ok(new { user.UserId, user.FirstName, user.LastName });
    }

    [HttpDelete("{id:int}")]
    [Authorize(Roles = "Admin")]
    public async Task<IActionResult> DeactivateUser(int id)
    {
        var actorId = GetCurrentUserId();
        if (actorId == null) return Unauthorized();
        if (id == actorId.Value) return BadRequest(new { message = "You cannot deactivate your own account." });

        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == id);
        if (user == null) return NotFound();
        var before = new { user.IsActive };
        user.IsActive = false;
        user.RefreshToken = null;
        user.RefreshTokenExpiry = null;
        user.UpdatedAt = DateTime.UtcNow;
        var now = DateTime.UtcNow;
        var activeSessions = await _db.UserSessions
            .Where(s => s.UserId == user.UserId && s.RevokedAt == null)
            .ToListAsync();
        foreach (var session in activeSessions)
            session.RevokedAt = now;

        var outstandingTokens = await _db.AccountSecurityTokens
            .Where(t => t.UserId == user.UserId && t.ConsumedAt == null)
            .ToListAsync();
        foreach (var token in outstandingTokens)
            token.ConsumedAt = now;

        await _db.SaveChangesAsync();
        _membershipCache?.InvalidateUser(user.UserId);
        await AuditLogWriter.WriteAsync(_db, HttpContext, actorId, action: "DEACTIVATE",
            resourceType: "User", resourceId: user.UserId, before: before, after: new { user.IsActive });
        return NoContent();
    }

    [HttpPost("{id:int}/reactivate")]
    [Authorize(Roles = "Admin")]
    public async Task<IActionResult> ReactivateUser(int id)
    {
        var actorId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (actorId == null || companyId == null) return Unauthorized();

        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == id);
        if (user == null) return NotFound();
        if (user.IsActive) return Ok(new { user.UserId, user.IsActive, message = "User is already active." });

        var relational = _db.Database.IsRelational();
        await using var transaction = relational
            ? await _db.Database.BeginTransactionAsync(IsolationLevel.Serializable)
            : null;
        try
        {
            var capacity = await _seatCapacity.CheckAndLockAsync(companyId.Value);
            if (capacity.Result != TenantSeatCapacityResult.Allowed)
            {
                if (transaction != null) await transaction.RollbackAsync();
                var statusCode = capacity.Result == TenantSeatCapacityResult.LimitReached
                    ? StatusCodes.Status409Conflict
                    : StatusCodes.Status403Forbidden;
                return StatusCode(statusCode, new
                {
                    code = "tenant_seat_capacity",
                    message = TenantSeatCapacityService.GetErrorMessage(capacity),
                    capacity.ActiveUsers,
                    capacity.PendingInvitations,
                    capacity.SeatsReserved,
                    capacity.MaxUsers
                });
            }

            user.IsActive = true;
            user.UpdatedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync();
            if (transaction != null) await transaction.CommitAsync();
        }
        catch
        {
            if (transaction != null) await transaction.RollbackAsync();
            throw;
        }

        await AuditLogWriter.WriteAsync(_db, HttpContext, actorId, action: "REACTIVATE",
            resourceType: "User", resourceId: user.UserId, before: new { IsActive = false }, after: new { user.IsActive });

        return Ok(new { user.UserId, user.IsActive, message = "User reactivated." });
    }

    [HttpGet("invitations")]
    [Authorize(Roles = "Admin,CEO,HR")]
    public async Task<IActionResult> GetInvitations()
    {
        var now = DateTime.UtcNow;
        var items = await _db.AccountSecurityTokens
            .AsNoTracking()
            .Where(t => t.Purpose == "Invitation" && t.ConsumedAt == null && t.ExpiresAt > now)
            .OrderByDescending(t => t.CreatedAt)
            .Select(t => new
            {
                t.AccountSecurityTokenId,
                t.Email,
                t.InvitedRole,
                t.DepartmentId,
                t.PositionId,
                t.CreatedAt,
                t.ExpiresAt
            })
            .ToListAsync();

        return Ok(new { items });
    }

    [HttpDelete("invitations/{tokenId:long}")]
    [Authorize(Roles = "Admin,CEO,HR")]
    public async Task<IActionResult> RevokeInvitation(long tokenId)
    {
        var actorId = GetCurrentUserId();
        if (actorId == null) return Unauthorized();

        var token = await _db.AccountSecurityTokens
            .FirstOrDefaultAsync(t => t.AccountSecurityTokenId == tokenId && t.Purpose == "Invitation" && t.ConsumedAt == null);
        if (token == null) return NotFound();

        token.ConsumedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        await AuditLogWriter.WriteAsync(_db, HttpContext, actorId, action: "REVOKE_INVITATION",
            resourceType: "AccountInvitation", before: new { token.Email, token.InvitedRole });
        return NoContent();
    }

    [HttpPost("invitations")]
    [EnableRateLimiting("auth")]
    [Authorize(Roles = "Admin,CEO,HR")]
    public async Task<IActionResult> CreateInvitation(
        [FromBody] CreateInvitationRequest request,
        CancellationToken cancellationToken)
    {
        var actorId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (actorId == null || companyId == null) return Unauthorized();

        var actorRole = GetCurrentRole();
        if (string.Equals(actorRole, "HR", StringComparison.OrdinalIgnoreCase) && request.Role > 2)
            return Forbid();
        if (!string.Equals(actorRole, "Admin", StringComparison.OrdinalIgnoreCase) &&
            request.Role == 5)
            return Forbid();

        var result = await _accountWorkflow.CreateInvitationAsync(
            companyId.Value,
            actorId.Value,
            request.Email,
            request.Role,
            request.DepartmentId,
            request.PositionId,
            cancellationToken);

        if (!result.Success)
        {
            if (result.Error != null && result.Error.Contains("seat limit", StringComparison.OrdinalIgnoreCase))
                return Conflict(new { code = "tenant_seat_capacity", message = result.Error });
            return BadRequest(new { message = result.Error });
        }

        await AuditLogWriter.WriteAsync(_db, HttpContext, actorId,
            action: "INVITE", resourceType: "AccountInvitation",
            after: new { email = request.Email.Trim().ToLowerInvariant(), role = request.Role, request.DepartmentId, request.PositionId });
        return Accepted(new { message = "Invitation email sent. The link is valid for 48 hours and can only be used once." });
    }

    private async Task<bool> ReferencesBelongToTenantAsync(int companyId, int? departmentId, int? positionId)
    {
        if (departmentId.HasValue &&
            !await _db.Departments.AnyAsync(d => d.DepartmentId == departmentId.Value && d.CompanyId == companyId))
            return false;
        if (positionId.HasValue)
        {
            var position = await _db.Positions.FirstOrDefaultAsync(p =>
                p.PositionId == positionId.Value && p.CompanyId == companyId);
            if (position == null || (departmentId.HasValue && position.DepartmentId.HasValue && position.DepartmentId != departmentId.Value))
                return false;
        }
        return true;
    }
}

public record CreateInvitationRequest(string Email, byte Role, int? DepartmentId, int? PositionId);

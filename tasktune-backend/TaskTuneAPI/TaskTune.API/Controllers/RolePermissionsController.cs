using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/role-permissions")]
[Authorize]
public class RolePermissionsController : BaseApiController
{
    private static readonly string[] ValidActions =
        ["access", "read", "create", "update", "delete", "export", "approve"];

    private readonly TaskTuneDbContext _db;

    public RolePermissionsController(TaskTuneDbContext db) => _db = db;

    [HttpGet("me")]
    public async Task<IActionResult> GetMyPermissions()
    {
        var companyId = GetCurrentCompanyId();
        var userId = GetCurrentUserId();
        if (companyId == null || userId == null) return Unauthorized();

        var roleName = GetCurrentRole() ?? "Employee";
        var roleId = MapRoleNameToByte(roleName);

        var rows = await _db.RolePermissions
            .AsNoTracking()
            .Where(rp => rp.CompanyId == companyId.Value && rp.Role == roleId)
            .OrderBy(rp => rp.Resource)
            .ThenBy(rp => rp.Action)
            .Select(rp => new EffectivePermissionDto(rp.Resource, rp.Action, rp.CanPerform))
            .ToListAsync();

        var effective = rows.Count > 0 ? rows : BuildDefaultRolePermissions(roleId);

        var matrix = new Dictionary<string, Dictionary<string, bool>>(StringComparer.OrdinalIgnoreCase);
        foreach (var item in effective)
        {
            if (!matrix.TryGetValue(item.Resource, out var actionMap))
            {
                actionMap = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
                matrix[item.Resource] = actionMap;
            }
            actionMap[item.Action] = item.CanPerform;
        }

        return Ok(new
        {
            role = roleName,
            roleId,
            items = effective,
            permissions = matrix
        });
    }

    [HttpGet]
    [Authorize(Roles = "CEO,Admin")]
    public async Task<IActionResult> GetPermissions()
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return BadRequest(new { message = "Company ID not found in token." });

        var permissions = await _db.RolePermissions
            .Where(rp => rp.CompanyId == companyId.Value)
            .OrderBy(rp => rp.Role)
            .ThenBy(rp => rp.Resource)
            .ThenBy(rp => rp.Action)
            .Select(rp => new
            {
                rp.PermissionId,
                rp.CompanyId,
                rp.Role,
                rp.Resource,
                rp.Action,
                rp.CanPerform,
                rp.CreatedAt
            })
            .ToListAsync();

        return Ok(permissions);
    }

    [HttpPut]
    [Authorize(Roles = "CEO,Admin")]
    public async Task<IActionResult> UpdatePermissions([FromBody] UpdateRolePermissionsRequest request)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();
        if (request?.Permissions == null || request.Permissions.Count == 0 || request.Permissions.Count > 500)
            return BadRequest(new { message = "Between 1 and 500 permission updates are required." });

        var allowedActions = new HashSet<string>(ValidActions, StringComparer.OrdinalIgnoreCase);
        var uniquePermissions = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var item in request.Permissions)
        {
            var res = item.Resource?.Trim() ?? string.Empty;
            var act = item.Action?.Trim() ?? string.Empty;
            if (item.Role > 5 || string.IsNullOrWhiteSpace(res) || res.Length > 80 ||
                string.IsNullOrWhiteSpace(act) || !allowedActions.Contains(act) ||
                !uniquePermissions.Add($"{item.Role}:{res}:{act}"))
            {
                return BadRequest(new { message = "Permission roles, resources, actions or duplicate entries are invalid." });
            }

            if (item.Role == 5 && !item.CanPerform &&
                (string.Equals(res, "role_permissions", StringComparison.OrdinalIgnoreCase) ||
                 string.Equals(res, "users", StringComparison.OrdinalIgnoreCase) ||
                 string.Equals(res, "settings", StringComparison.OrdinalIgnoreCase)) &&
                (string.Equals(act, "access", StringComparison.OrdinalIgnoreCase) ||
                 string.Equals(act, "read", StringComparison.OrdinalIgnoreCase) ||
                 string.Equals(act, "update", StringComparison.OrdinalIgnoreCase)))
            {
                return BadRequest(new { message = $"Admin access to {res}:{act} cannot be disabled (anti-lockout policy)." });
            }
        }

        foreach (var item in request.Permissions)
        {
            var res = item.Resource.Trim();
            var act = item.Action.Trim().ToLowerInvariant();
            var existing = await _db.RolePermissions
                .FirstOrDefaultAsync(rp =>
                    rp.CompanyId == companyId.Value &&
                    rp.Role == item.Role &&
                    rp.Resource == res &&
                    rp.Action == act);

            if (existing != null)
            {
                existing.CanPerform = item.CanPerform;
            }
            else
            {
                _db.RolePermissions.Add(new RolePermission
                {
                    CompanyId = companyId.Value,
                    Role = item.Role,
                    Resource = res,
                    Action = act,
                    CanPerform = item.CanPerform,
                    CreatedAt = DateTime.UtcNow
                });
            }
        }

        await _db.SaveChangesAsync();
        return Ok(new { message = "Permissions updated successfully." });
    }

    private static byte MapRoleNameToByte(string role) => role.ToLowerInvariant() switch
    {
        "supervisor" => 1,
        "manager" => 2,
        "hr" => 3,
        "ceo" => 4,
        "admin" => 5,
        _ => 0
    };

    private static List<EffectivePermissionDto> BuildDefaultRolePermissions(byte role) => role switch
    {
        5 => [
            new("dashboard", "access", true), new("projects", "access", true), new("projects", "create", true), new("projects", "update", true), new("projects", "delete", true),
            new("tasks", "access", true), new("tasks", "create", true), new("tasks", "update", true), new("tasks", "delete", true),
            new("evaluations", "access", true), new("evaluations", "create", true),
            new("reports", "access", true), new("reports", "create", true),
            new("communications", "access", true), new("communications", "create", true), new("communications", "approve", true),
            new("users", "access", true), new("users", "create", true), new("users", "update", true), new("users", "delete", true),
            new("ai", "access", true), new("ai", "update", true),
            new("role_permissions", "access", true), new("role_permissions", "update", true),
            new("org_chart", "access", true), new("audit", "access", true), new("audit", "export", true),
            new("billing", "access", true), new("billing", "update", true), new("settings", "access", true)
        ],
        4 => [
            new("dashboard", "access", true), new("projects", "access", true), new("projects", "create", true), new("projects", "update", true), new("projects", "delete", true),
            new("tasks", "access", true), new("tasks", "create", true), new("tasks", "update", true), new("tasks", "delete", true),
            new("evaluations", "access", true), new("evaluations", "create", true),
            new("reports", "access", true), new("reports", "create", true),
            new("communications", "access", true), new("communications", "create", true), new("communications", "approve", true),
            new("users", "access", true), new("users", "update", true),
            new("ai", "access", true), new("ai", "update", true),
            new("role_permissions", "access", true), new("role_permissions", "update", true),
            new("org_chart", "access", true), new("audit", "access", true), new("audit", "export", true),
            new("billing", "access", true), new("billing", "update", true), new("settings", "access", true)
        ],
        3 => [
            new("dashboard", "access", true), new("users", "access", true), new("users", "update", true),
            new("evaluations", "access", true), new("reports", "access", true), new("reports", "create", true),
            new("communications", "access", true), new("communications", "create", true), new("communications", "approve", true),
            new("org_chart", "access", true), new("settings", "access", true)
        ],
        2 => [
            new("dashboard", "access", true), new("projects", "access", true), new("projects", "create", true), new("projects", "update", true),
            new("tasks", "access", true), new("tasks", "create", true), new("tasks", "update", true),
            new("evaluations", "access", true), new("evaluations", "create", true),
            new("reports", "access", true), new("org_chart", "access", true), new("settings", "access", true)
        ],
        1 => [
            new("dashboard", "access", true), new("projects", "access", true), new("projects", "create", true), new("projects", "update", true),
            new("tasks", "access", true), new("tasks", "create", true), new("tasks", "update", true),
            new("evaluations", "access", true), new("evaluations", "create", true),
            new("reports", "access", true), new("org_chart", "access", true), new("settings", "access", true)
        ],
        _ => [
            new("dashboard", "access", true), new("projects", "access", true),
            new("tasks", "access", true), new("evaluations", "access", true),
            new("org_chart", "access", true), new("settings", "access", true)
        ]
    };

    private sealed record EffectivePermissionDto(string Resource, string Action, bool CanPerform);
}

public record UpdateRolePermissionsRequest(List<RolePermissionUpdateItem> Permissions);

public record RolePermissionUpdateItem(byte Role, string Resource, string Action, bool CanPerform);

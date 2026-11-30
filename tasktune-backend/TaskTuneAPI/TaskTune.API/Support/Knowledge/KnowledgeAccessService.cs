using Microsoft.EntityFrameworkCore;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Support.Knowledge;

public sealed class KnowledgeAccessService(TaskTuneDbContext db)
{
    public static bool CanCreateCollection(User? user) =>
        user is { IsActive: true } && user.Role is 1 or 2 or 3 or 4 or 5;

    public static bool IsCompanyWideManager(User? user) =>
        user is { IsActive: true } && user.Role is 4 or 5;

    public async Task<HashSet<int>> GetAccessibleCollectionIdsAsync(
        User? user,
        string requiredPermission = "Read",
        CancellationToken cancellationToken = default)
    {
        if (user is not { IsActive: true })
            return [];

        var activeIds = db.KnowledgeCollections
            .AsNoTracking()
            .Where(c => c.CompanyId == user.CompanyId && c.IsActive)
            .Select(c => c.CollectionId);

        if (IsCompanyWideManager(user))
        {
            var allIds = await activeIds.ToListAsync(cancellationToken);
            return [.. allIds];
        }

        var createdIds = await db.KnowledgeCollections
            .AsNoTracking()
            .Where(c => c.CompanyId == user.CompanyId && c.IsActive && c.CreatedByUserId == user.UserId)
            .Select(c => c.CollectionId)
            .ToListAsync(cancellationToken);

        var requireManage = string.Equals(requiredPermission, "Manage", StringComparison.OrdinalIgnoreCase);
        var roleInt = (int)user.Role;
        var deptId = user.DepartmentId ?? -1;
        var posId = user.PositionId ?? -1;

        var grantedIds = await db.KnowledgeCollectionAccesses
            .AsNoTracking()
            .Where(a => a.CompanyId == user.CompanyId &&
                        a.Collection.CompanyId == user.CompanyId &&
                        a.Collection.IsActive &&
                        (!requireManage || a.Permission == "Manage") &&
                        ((a.GranteeType == "User" && a.GranteeId == user.UserId) ||
                         (a.GranteeType == "Role" && a.GranteeId == roleInt) ||
                         (deptId > 0 && a.GranteeType == "Department" && a.GranteeId == deptId) ||
                         (posId > 0 && a.GranteeType == "Position" && a.GranteeId == posId)))
            .Select(a => a.CollectionId)
            .Distinct()
            .ToListAsync(cancellationToken);

        var combined = new HashSet<int>(createdIds);
        foreach (var id in grantedIds)
            combined.Add(id);

        return combined;
    }

    public async Task<bool> HasAccessAsync(
        User? user,
        int collectionId,
        string requiredPermission = "Read",
        CancellationToken cancellationToken = default)
    {
        var ids = await GetAccessibleCollectionIdsAsync(user, requiredPermission, cancellationToken);
        return ids.Contains(collectionId);
    }
}

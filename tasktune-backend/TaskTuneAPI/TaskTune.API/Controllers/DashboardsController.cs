using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class DashboardsController : BaseApiController
{
    private readonly TaskTuneDbContext _db;

    public DashboardsController(TaskTuneDbContext db) => _db = db;

    [HttpGet("employee")]
    public async Task<IActionResult> EmployeeDashboard()
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();

        var tasks = await _db.Tasks.Where(t => t.AssignedTo == userId.Value).ToListAsync();

        var now = DateTime.UtcNow;
        var sixMonthsAgo = new DateTime(now.Year, now.Month, 1).AddMonths(-5);

        var completedByMonth = tasks
            .Where(t => t.Status == 2 && t.UpdatedAt >= sixMonthsAgo)
            .GroupBy(t => new { t.UpdatedAt.Year, t.UpdatedAt.Month })
            .ToDictionary(g => g.Key, g => g.Count());

        var completionTrend = Enumerable.Range(0, 6).Select(i =>
        {
            var date = sixMonthsAgo.AddMonths(i);
            var key = new { date.Year, date.Month };
            return new
            {
                month = date.ToString("MMM yyyy"),
                completed = completedByMonth.GetValueOrDefault(key, 0)
            };
        }).ToList();

        var statusMap = new Dictionary<int, (string Name, string Color)>
        {
            { 0, ("Not Started", "#6B7280") },
            { 1, ("In Progress", "#F97316") },
            { 2, ("Completed", "#22C55E") },
            { 3, ("In Review", "#3B82F6") }
        };

        var taskStatusDistribution = tasks
            .GroupBy(t => t.Status)
            .Where(g => statusMap.ContainsKey(g.Key))
            .Select(g => new
            {
                name = statusMap[g.Key].Name,
                value = g.Count(),
                color = statusMap[g.Key].Color
            })
            .ToList();

        var avgScore = await _db.Evaluations
            .Where(e => e.EvaluatedUserId == userId.Value)
            .Select(e => (double?)e.OverallScore)
            .AverageAsync() ?? 0;

        return Ok(new
        {
            TotalTasks = tasks.Count,
            CompletedTasks = tasks.Count(t => t.Status == 2),
            ActiveTasks = tasks.Count(t => t.Status == 1),
            OverdueTasks = tasks.Count(t => t.DueDate < DateOnly.FromDateTime(now) && t.Status != 2),
            AverageScore = Math.Round(avgScore, 2),
            CompletionTrend = completionTrend,
            TaskStatusDistribution = taskStatusDistribution
        });
    }

    [HttpGet("supervisor")]
    [Authorize(Roles = "Supervisor,Manager,CEO,Admin")]
    public async Task<IActionResult> SupervisorDashboard()
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserId == userId.Value);
        if (user == null) return Unauthorized();

        var taskScope = _db.Tasks
            .Include(t => t.Project)
            .Include(t => t.AssignedToNavigation)
            .Where(t => t.Project.CompanyId == companyId.Value);

        if (user.Role is 1 or 2)
        {
            taskScope = user.DepartmentId.HasValue
                ? taskScope.Where(t => t.Project.ManagerId == userId.Value ||
                    t.CreatedBy == userId.Value || t.AssignedTo == userId.Value ||
                    t.AssignedToNavigation.DepartmentId == user.DepartmentId.Value)
                : taskScope.Where(t => t.Project.ManagerId == userId.Value ||
                    t.CreatedBy == userId.Value || t.AssignedTo == userId.Value);
        }

        var scopedTasks = await taskScope.AsNoTracking().ToListAsync();
        var scopedTaskIds = scopedTasks.Select(t => t.TaskId).ToHashSet();
        var reviewedTaskIds = (await _db.Evaluations
            .AsNoTracking()
            .Where(e => scopedTaskIds.Contains(e.TaskId))
            .Select(e => e.TaskId)
            .Distinct()
            .ToListAsync()).ToHashSet();

        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var pendingReviews = scopedTasks.Count(t => (t.Status == 3 || t.CompletionPercentage >= 100) && !reviewedTaskIds.Contains(t.TaskId));

        return Ok(new
        {
            TotalTasks = scopedTasks.Count,
            CompletedTasks = scopedTasks.Count(t => t.Status == 2),
            InProgressTasks = scopedTasks.Count(t => t.Status == 1),
            InReviewTasks = scopedTasks.Count(t => t.Status == 3),
            OverdueTasks = scopedTasks.Count(t => t.DueDate < today && t.Status != 2),
            PendingReviews = pendingReviews,
            TeamMembersCount = scopedTasks.Select(t => t.AssignedTo).Distinct().Count(),
            RecentTasks = scopedTasks
                .OrderByDescending(t => t.UpdatedAt)
                .Take(8)
                .Select(t => new
                {
                    t.TaskId,
                    t.TaskName,
                    t.Status,
                    t.CompletionPercentage,
                    t.DueDate,
                    Assignee = t.AssignedToNavigation?.FullName ?? ""
                })
        });
    }

    [HttpGet("executive")]
    [Authorize(Roles = "Manager,CEO,Admin")]
    public async Task<IActionResult> ExecutiveDashboard()
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return BadRequest(new { message = "Company ID not found in token." });

        var projects = await _db.Projects.AsNoTracking().Where(p => p.CompanyId == companyId.Value).ToListAsync();
        var tasks = await _db.Tasks.AsNoTracking().Include(t => t.Project).Where(t => t.Project.CompanyId == companyId.Value).ToListAsync();
        var departments = await _db.Departments.AsNoTracking().Where(d => d.CompanyId == companyId.Value).ToListAsync();
        var evals = await _db.Evaluations.AsNoTracking()
            .Include(e => e.EvaluatedUser)
                .ThenInclude(u => u.Department)
            .Include(e => e.Task)
                .ThenInclude(t => t.Project)
            .Where(e => e.Task.Project.CompanyId == companyId.Value)
            .ToListAsync();

        var evalsByUser = evals.GroupBy(e => e.EvaluatedUserId).ToDictionary(g => g.Key, g => g.ToList());
        var deptPerformance = departments.Select(d =>
        {
            var deptEvals = evals.Where(e => e.EvaluatedUser?.DepartmentId == d.DepartmentId).ToList();
            return new DeptScoreDto(
                d.DepartmentName,
                deptEvals.Count == 0 ? 0 : Math.Round(deptEvals.Average(x => (double)x.OverallScore), 1));
        }).ToList();

        var now = DateTime.UtcNow;
        var sixMonthsAgo = new DateTime(now.Year, now.Month, 1, 0, 0, 0, DateTimeKind.Utc).AddMonths(-5);
        var monthlyGrouped = evals
            .Where(e => e.CreatedAt >= sixMonthsAgo)
            .GroupBy(e => (e.CreatedAt.Year, e.CreatedAt.Month))
            .ToDictionary(g => g.Key, g => new
            {
                AvgOverall = Math.Round(g.Average(x => (double)x.OverallScore), 1),
                AvgQuality = Math.Round(g.Average(x => (double)x.QualityScore), 1),
                AvgTimeliness = Math.Round(g.Average(x => (double)x.TimelinessScore), 1)
            });

        var performanceTrend = Enumerable.Range(0, 6).Select(i =>
        {
            var date = sixMonthsAgo.AddMonths(i);
            var m = monthlyGrouped.GetValueOrDefault((date.Year, date.Month));
            return new
            {
                month = date.ToString("MMM yyyy"),
                overall = m?.AvgOverall ?? 0,
                quality = m?.AvgQuality ?? 0,
                timeliness = m?.AvgTimeliness ?? 0
            };
        }).ToList();

        var topPerformersResult = evalsByUser
            .Select(kvp =>
            {
                var sampleUser = kvp.Value.First().EvaluatedUser;
                return new TopPerformerDto(
                    kvp.Key,
                    sampleUser?.FullName ?? $"{sampleUser?.FirstName} {sampleUser?.LastName}".Trim(),
                    sampleUser?.Department?.DepartmentName ?? "Unassigned",
                    Math.Round(kvp.Value.Average(x => (double)x.OverallScore), 1));
            })
            .OrderByDescending(p => p.OverallScore)
            .Take(5)
            .ToList();

        var today = DateOnly.FromDateTime(now);
        return Ok(new
        {
            TotalProjects = projects.Count,
            ActiveProjects = projects.Count(p => p.Status == 1),
            CompletedProjects = projects.Count(p => p.Status == 2),
            TotalUsers = await _db.Users.CountAsync(u => u.CompanyId == companyId.Value && u.IsActive),
            TotalTasks = tasks.Count,
            CompletedTasks = tasks.Count(t => t.Status == 2),
            OverdueTasks = tasks.Count(t => t.DueDate < today && t.Status != 2),
            Departments = deptPerformance,
            PerformanceTrend = performanceTrend,
            TopPerformers = topPerformersResult,
            RiskAlerts = tasks
                .Where(t => t.DueDate < today && t.Status != 2)
                .OrderBy(t => t.DueDate)
                .Take(5)
                .Select(t => new
                {
                    type = "overdue",
                    severity = "high",
                    message = $"{t.TaskName} is overdue",
                    detail = $"{t.Project?.ProjectName ?? "Project"} deadline was {t.DueDate:yyyy-MM-dd}"
                })
                .ToList()
        });
    }

    [HttpGet("hr")]
    [Authorize(Roles = "HR,CEO,Admin")]
    public async Task<IActionResult> HRDashboard()
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return BadRequest(new { message = "Company ID not found in token." });

        var users = await _db.Users
            .AsNoTracking()
            .Include(u => u.Department)
            .Where(u => u.CompanyId == companyId.Value)
            .ToListAsync();
        var departments = await _db.Departments.AsNoTracking().Where(d => d.CompanyId == companyId.Value).ToListAsync();
        var evals = await _db.Evaluations.AsNoTracking()
            .Where(e => e.EvaluatedUser.CompanyId == companyId.Value)
            .ToListAsync();
        var tasks = await _db.Tasks.AsNoTracking()
            .Where(t => t.Project.CompanyId == companyId.Value)
            .ToListAsync();

        var avgScore = evals.Count == 0 ? 0 : evals.Average(e => (double)e.OverallScore);
        var lowPerformers = evals.GroupBy(e => e.EvaluatedUserId).Count(g => g.Average(x => (double)x.OverallScore) < 50);

        var departmentEngagement = departments.Select(d =>
        {
            var userIds = users.Where(u => u.DepartmentId == d.DepartmentId).Select(u => u.UserId).ToHashSet();
            var deptEvals = evals.Where(e => userIds.Contains(e.EvaluatedUserId)).ToList();
            return new
            {
                dept = d.DepartmentName,
                avg = deptEvals.Count == 0 ? 0 : Math.Round(deptEvals.Average(e => (double)e.OverallScore), 1)
            };
        }).ToList();

        var weeklyRanges = Enumerable.Range(0, 4)
            .Select(offset =>
            {
                var end = DateTime.UtcNow.Date.AddDays(-(offset * 7));
                var start = end.AddDays(-6);
                return (start, end);
            })
            .Reverse()
            .ToArray();

        double WeekAvg(HashSet<int> userIds, (DateTime start, DateTime end) w)
        {
            var items = evals.Where(e => userIds.Contains(e.EvaluatedUserId) && e.CreatedAt >= w.start && e.CreatedAt <= w.end.AddDays(1)).ToList();
            return items.Count == 0 ? 0 : Math.Round(items.Average(e => (double)e.OverallScore), 1);
        }

        var engagementHeatmap = departments.Select(d =>
        {
            var userIds = users.Where(u => u.DepartmentId == d.DepartmentId).Select(u => u.UserId).ToHashSet();
            return new
            {
                department = d.DepartmentName,
                week1 = WeekAvg(userIds, weeklyRanges[0]),
                week2 = WeekAvg(userIds, weeklyRanges[1]),
                week3 = WeekAvg(userIds, weeklyRanges[2]),
                week4 = WeekAvg(userIds, weeklyRanges[3])
            };
        }).ToList();

        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var lowPerformersList = users
            .Where(u => u.IsActive)
            .Select(u =>
            {
                var uEvals = evals.Where(e => e.EvaluatedUserId == u.UserId).ToList();
                var uAvg = uEvals.Count == 0 ? 0 : Math.Round(uEvals.Average(e => (double)e.OverallScore), 1);
                var delays = tasks.Count(t => t.AssignedTo == u.UserId && t.DueDate < today && t.Status != 2);
                return new
                {
                    employeeName = u.FullName ?? $"{u.FirstName} {u.LastName}",
                    department = u.Department?.DepartmentName ?? "Unassigned",
                    averageScore = uAvg,
                    delayCount = delays
                };
            })
            .Where(u => (u.averageScore > 0 && u.averageScore < 50) || u.delayCount >= 2)
            .OrderBy(u => u.averageScore)
            .ThenByDescending(u => u.delayCount)
            .Take(8)
            .Select(u => new
            {
                u.employeeName,
                u.department,
                u.averageScore,
                u.delayCount,
                reason = u.averageScore > 0 && u.averageScore < 50
                    ? $"Average score is {u.averageScore}%"
                    : $"{u.delayCount} overdue tasks"
            })
            .ToList();

        return Ok(new
        {
            TotalEmployees = users.Count(u => u.IsActive),
            InactiveEmployees = users.Count(u => !u.IsActive),
            AverageScore = Math.Round(avgScore, 2),
            LowPerformers = lowPerformers,
            RecentCommunications = await _db.CommunicationLogs
                .CountAsync(c => c.CompanyId == companyId.Value && c.SentAt > DateTime.UtcNow.AddDays(-30)),
            DepartmentCount = departments.Count,
            EngagementData = departmentEngagement,
            EngagementHeatmap = engagementHeatmap,
            LowPerformersList = lowPerformersList
        });
    }

    [HttpGet("admin")]
    [Authorize(Roles = "Admin")]
    public async Task<IActionResult> AdminDashboard()
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return BadRequest(new { message = "Company ID not found in token." });

        return Ok(new
        {
            TotalUsers = await _db.Users.CountAsync(u => u.CompanyId == companyId.Value),
            ActiveUsers = await _db.Users.CountAsync(u => u.CompanyId == companyId.Value && u.IsActive),
            TotalProjects = await _db.Projects.CountAsync(p => p.CompanyId == companyId.Value),
            TotalTasks = await _db.Tasks.CountAsync(t => t.Project.CompanyId == companyId.Value),
            RecentAuditLogs = await _db.AuditLogs.CountAsync(l => l.Timestamp > DateTime.UtcNow.AddDays(-7)),
            AIActionsToday = await _db.AIActionsLogs.CountAsync(a => a.Timestamp > DateTime.UtcNow.AddDays(-1))
        });
    }
}

public record DeptScoreDto(string Name, double Score);
public record MonthlyEvalDto(int Yr, int Mo, double AvgOverall, double AvgQuality, double AvgTimeliness);
public record TopPerformerDto(int UserId, string FullName, string Department, double OverallScore);

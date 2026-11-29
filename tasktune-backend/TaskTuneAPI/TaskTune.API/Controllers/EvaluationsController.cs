using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Support;
using TaskTune.Application.DTOs.Evaluations;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class EvaluationsController : BaseApiController
{
    private readonly TaskTuneDbContext _db;
    private readonly ITaskService _taskService;

    public EvaluationsController(TaskTuneDbContext db, ITaskService taskService)
    {
        _db = db;
        _taskService = taskService;
    }

    [HttpPost]
    [Authorize(Roles = "Supervisor,Manager,CEO,Admin")]
    public async Task<IActionResult> CreateEvaluation([FromBody] CreateEvaluationDto dto)
    {
        var evaluatorId = GetCurrentUserId();
        if (evaluatorId == null) return Unauthorized();
        if (!await _taskService.CanAccessTaskAsync(dto.TaskId, evaluatorId.Value)) return NotFound();

        if (!IsValidScore(dto.OverallScore) ||
            (dto.QualityScore.HasValue && !IsValidScore(dto.QualityScore.Value)) ||
            (dto.TimelinessScore.HasValue && !IsValidScore(dto.TimelinessScore.Value)) ||
            (dto.CollaborationScore.HasValue && !IsValidScore(dto.CollaborationScore.Value)))
        {
            return BadRequest(new { message = "Evaluation scores must be between 0 and 100." });
        }

        if (dto.RiskLevel > 5)
            return BadRequest(new { message = "RiskLevel must be between 0 and 5." });

        var task = await _db.Tasks.FirstOrDefaultAsync(t => t.TaskId == dto.TaskId);
        if (task == null || task.AssignedTo != dto.EvaluatedUserId)
            return BadRequest(new { message = "The evaluated employee must be the assignee of the selected task." });

        var eval = new Evaluation
        {
            TaskId = dto.TaskId,
            EvaluatedUserId = dto.EvaluatedUserId,
            EvaluatorId = evaluatorId.Value,
            OverallScore = dto.OverallScore,
            QualityScore = dto.QualityScore ?? dto.OverallScore,
            TimelinessScore = dto.TimelinessScore ?? dto.OverallScore,
            CollaborationScore = dto.CollaborationScore ?? dto.OverallScore,
            RiskLevel = dto.RiskLevel,
            ManualFeedback = dto.ManualFeedback?.Trim(),
            AiGeneratedFeedback = dto.AiGeneratedFeedback?.Trim(),
            Status = 1,
            SubmittedAt = DateTime.UtcNow,
            CreatedAt = DateTime.UtcNow
        };
        _db.Evaluations.Add(eval);

        if (!string.IsNullOrWhiteSpace(dto.Decision))
        {
            var decision = dto.Decision.Trim();
            if (string.Equals(decision, "Approved", StringComparison.OrdinalIgnoreCase))
            {
                task.Status = 2;
                task.CompletionPercentage = 100;
                task.UpdatedAt = DateTime.UtcNow;
            }
            else if (string.Equals(decision, "ReworkRequested", StringComparison.OrdinalIgnoreCase))
            {
                task.Status = 1;
                if (task.CompletionPercentage >= 100) task.CompletionPercentage = 80;
                task.UpdatedAt = DateTime.UtcNow;
            }
            else
            {
                return BadRequest(new { message = "Decision must be Approved or ReworkRequested." });
            }
        }

        await _db.SaveChangesAsync();
        await AuditLogWriter.WriteAsync(_db, HttpContext, evaluatorId, action: "CREATE",
            resourceType: "Evaluation", resourceId: eval.EvaluationId,
            after: new { eval.EvaluationId, eval.TaskId, eval.EvaluatedUserId, eval.OverallScore, dto.Decision });

        return CreatedAtAction(nameof(GetEvaluation), new { id = eval.EvaluationId }, new
        {
            eval.EvaluationId,
            eval.TaskId,
            eval.EvaluatedUserId,
            eval.EvaluatorId,
            eval.OverallScore,
            eval.QualityScore,
            eval.TimelinessScore,
            eval.CollaborationScore,
            taskStatus = task.Status
        });
    }

    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetEvaluation(int id)
    {
        var currentUserId = GetCurrentUserId();
        if (currentUserId == null) return Unauthorized();
        var eval = await _db.Evaluations
            .Include(e => e.EvaluatedUser)
            .Include(e => e.Evaluator)
            .FirstOrDefaultAsync(e => e.EvaluationId == id);
        if (eval == null) return NotFound();
        var role = GetCurrentRole();
        if (role is not ("Admin" or "CEO" or "HR" or "Manager") &&
            eval.EvaluatedUserId != currentUserId.Value &&
            eval.EvaluatorId != currentUserId.Value &&
            !await _taskService.CanAccessTaskAsync(eval.TaskId, currentUserId.Value))
            return NotFound();

        return Ok(new
        {
            eval.EvaluationId,
            eval.TaskId,
            eval.EvaluatedUserId,
            EvaluatedUserName = eval.EvaluatedUser?.FullName ?? "",
            eval.EvaluatorId,
            EvaluatorName = eval.Evaluator?.FullName ?? "",
            eval.OverallScore,
            eval.QualityScore,
            eval.TimelinessScore,
            eval.CollaborationScore,
            eval.RiskLevel,
            eval.ManualFeedback,
            eval.AiGeneratedFeedback,
            eval.Status,
            eval.SubmittedAt,
            eval.CreatedAt
        });
    }

    [HttpGet("task/{taskId:int}")]
    public async Task<IActionResult> GetTaskEvaluations(int taskId)
    {
        var currentUserId = GetCurrentUserId();
        if (currentUserId == null) return Unauthorized();
        if (!await _taskService.CanAccessTaskAsync(taskId, currentUserId.Value)) return NotFound();

        var items = await _db.Evaluations
            .AsNoTracking()
            .Include(e => e.EvaluatedUser)
            .Include(e => e.Evaluator)
            .Where(e => e.TaskId == taskId)
            .OrderByDescending(e => e.CreatedAt)
            .Select(e => new
            {
                e.EvaluationId,
                e.TaskId,
                e.EvaluatedUserId,
                EvaluatedUserName = e.EvaluatedUser != null ? (e.EvaluatedUser.FullName ?? (e.EvaluatedUser.FirstName + " " + e.EvaluatedUser.LastName)) : "",
                e.EvaluatorId,
                EvaluatorName = e.Evaluator != null ? (e.Evaluator.FullName ?? (e.Evaluator.FirstName + " " + e.Evaluator.LastName)) : "",
                e.OverallScore,
                e.QualityScore,
                e.TimelinessScore,
                e.CollaborationScore,
                e.RiskLevel,
                e.ManualFeedback,
                e.AiGeneratedFeedback,
                e.Status,
                e.CreatedAt
            })
            .ToListAsync();

        return Ok(new { items });
    }

    [HttpGet("user/{userId:int}")]
    public async Task<IActionResult> GetUserEvaluations(int userId)
    {
        var currentUserId = GetCurrentUserId();
        if (currentUserId == null) return Unauthorized();
        var role = GetCurrentRole();
        if (userId != currentUserId.Value && role is not ("Admin" or "CEO" or "HR" or "Manager"))
        {
            var currentUser = await _db.Users.FirstOrDefaultAsync(u => u.UserId == currentUserId.Value);
            var targetUser = await _db.Users.FirstOrDefaultAsync(u => u.UserId == userId);
            if (role != "Supervisor" || currentUser == null || targetUser == null ||
                currentUser.DepartmentId != targetUser.DepartmentId)
                return Forbid();
        }

        var evals = await _db.Evaluations
            .Include(e => e.Task)
            .Where(e => e.EvaluatedUserId == userId)
            .OrderByDescending(e => e.CreatedAt)
            .Select(e => new
            {
                e.EvaluationId,
                e.TaskId,
                TaskName = e.Task != null ? e.Task.TaskName : "",
                e.EvaluatorId,
                e.OverallScore,
                e.QualityScore,
                e.TimelinessScore,
                e.CollaborationScore,
                e.RiskLevel,
                e.ManualFeedback,
                e.AiGeneratedFeedback,
                e.Status,
                e.CreatedAt
            })
            .ToListAsync();
        return Ok(evals);
    }

    [HttpGet("my")]
    public async Task<IActionResult> GetMyEvaluations()
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();

        var role = GetCurrentRole();
        if (role is "Supervisor" or "Manager" or "CEO" or "Admin")
        {
            return Ok(await GetReviewerEvaluationsAsync(userId.Value, role));
        }

        var evals = await _db.Evaluations
            .Include(e => e.Task)
            .Where(e => e.EvaluatedUserId == userId.Value)
            .OrderByDescending(e => e.CreatedAt)
            .Select(e => new
            {
                type = "employee",
                e.EvaluationId,
                e.TaskId,
                TaskName = e.Task != null ? e.Task.TaskName : "",
                e.EvaluatorId,
                e.OverallScore,
                e.QualityScore,
                e.TimelinessScore,
                e.CollaborationScore,
                e.RiskLevel,
                e.ManualFeedback,
                e.AiGeneratedFeedback,
                e.Status,
                e.CreatedAt
            })
            .ToListAsync();

        return Ok(evals);
    }

    private async Task<List<object>> GetReviewerEvaluationsAsync(int reviewerId, string? role)
    {
        var reviewer = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserId == reviewerId);
        if (reviewer == null) return [];

        var tasksQuery = _db.Tasks
            .Include(t => t.AssignedToNavigation)
                .ThenInclude(u => u.Department)
            .Include(t => t.Project)
            .AsQueryable();

        tasksQuery = role switch
        {
            "Supervisor" when reviewer.DepartmentId.HasValue => tasksQuery.Where(t =>
                t.CreatedBy == reviewerId ||
                t.AssignedToNavigation.DepartmentId == reviewer.DepartmentId),
            "Supervisor" => tasksQuery.Where(t => t.CreatedBy == reviewerId || t.AssignedTo == reviewerId),
            "Manager" => tasksQuery.Where(t => t.Project.ManagerId == reviewerId || t.CreatedBy == reviewerId || t.Project.CompanyId == reviewer.CompanyId),
            "CEO" or "Admin" or "HR" => tasksQuery.Where(t => t.Project.CompanyId == reviewer.CompanyId),
            _ => tasksQuery.Where(t => t.AssignedTo == reviewerId || t.CreatedBy == reviewerId),
        };

        var candidateTasks = await tasksQuery
            .Where(t => t.CompletionPercentage >= 100 || t.Status == 2 || t.Status == 3)
            .OrderByDescending(t => t.UpdatedAt)
            .Select(t => new
            {
                t.TaskId,
                t.TaskName,
                t.ProjectId,
                ProjectName = t.Project != null ? t.Project.ProjectName : "",
                t.AssignedTo,
                EmployeeName = t.AssignedToNavigation != null ? (t.AssignedToNavigation.FullName ?? (t.AssignedToNavigation.FirstName + " " + t.AssignedToNavigation.LastName)) : "",
                DepartmentName = t.AssignedToNavigation != null && t.AssignedToNavigation.Department != null ? t.AssignedToNavigation.Department.DepartmentName : "Unassigned",
                t.CompletionPercentage,
                t.UpdatedAt
            })
            .ToListAsync();

        var taskIds = candidateTasks.Select(t => t.TaskId).ToList();
        var existingEvaluations = await _db.Evaluations
            .Where(e => e.EvaluatorId == reviewerId && taskIds.Contains(e.TaskId))
            .OrderByDescending(e => e.CreatedAt)
            .Select(e => new
            {
                e.EvaluationId,
                e.TaskId,
                TaskName = e.Task != null ? e.Task.TaskName : "",
                e.EvaluatedUserId,
                EmployeeName = e.EvaluatedUser != null ? (e.EvaluatedUser.FullName ?? (e.EvaluatedUser.FirstName + " " + e.EvaluatedUser.LastName)) : "",
                DepartmentName = e.EvaluatedUser != null && e.EvaluatedUser.Department != null ? e.EvaluatedUser.Department.DepartmentName : "Unassigned",
                e.OverallScore,
                e.QualityScore,
                e.TimelinessScore,
                e.CollaborationScore,
                e.ManualFeedback,
                e.AiGeneratedFeedback,
                e.Status,
                e.CreatedAt
            })
            .ToListAsync();

        var reviewedByTaskId = new Dictionary<int, dynamic>();
        foreach (var e in existingEvaluations)
            reviewedByTaskId.TryAdd(e.TaskId, e);

        var pending = candidateTasks
            .Where(t => !reviewedByTaskId.ContainsKey(t.TaskId))
            .Select(t => new
            {
                createdAt = t.UpdatedAt,
                item = (object)new
                {
                    type = "reviewer",
                    reviewState = "Pending Review",
                    needsReview = true,
                    evaluationId = (int?)null,
                    taskId = t.TaskId,
                    taskName = t.TaskName,
                    evaluatedUserId = t.AssignedTo,
                    employeeName = t.EmployeeName,
                    departmentName = t.DepartmentName,
                    overallScore = (decimal?)null,
                    qualityScore = (decimal?)null,
                    timelinessScore = (decimal?)null,
                    collaborationScore = (decimal?)null,
                    manualFeedback = (string?)null,
                    aiGeneratedFeedback = (string?)null,
                    createdAt = t.UpdatedAt,
                    completionPercentage = t.CompletionPercentage
                }
            });

        var reviewed = existingEvaluations.Select(e => new
        {
            createdAt = e.CreatedAt,
            item = (object)new
            {
                type = "reviewer",
                reviewState = "Reviewed",
                needsReview = false,
                e.EvaluationId,
                e.TaskId,
                taskName = e.TaskName,
                e.EvaluatedUserId,
                employeeName = e.EmployeeName,
                departmentName = e.DepartmentName,
                e.OverallScore,
                e.QualityScore,
                e.TimelinessScore,
                e.CollaborationScore,
                e.ManualFeedback,
                e.AiGeneratedFeedback,
                e.CreatedAt
            }
        });

        return pending.Concat(reviewed)
            .OrderByDescending(entry => entry.createdAt)
            .Select(entry => entry.item)
            .ToList();
    }

    private static bool IsValidScore(decimal score) => score >= 0m && score <= 100m;
}

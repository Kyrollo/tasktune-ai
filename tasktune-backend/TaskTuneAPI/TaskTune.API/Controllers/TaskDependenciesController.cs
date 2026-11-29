using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/tasks/{taskId:int}/dependencies")]
[Authorize]
public sealed class TaskDependenciesController : BaseApiController
{
    private readonly TaskTuneDbContext _db;
    private readonly ITaskService _taskService;

    public TaskDependenciesController(TaskTuneDbContext db, ITaskService taskService)
    {
        _db = db;
        _taskService = taskService;
    }

    [HttpGet]
    public async Task<IActionResult> GetDependencies(int taskId, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();
        if (!await _taskService.CanAccessTaskAsync(taskId, userId.Value)) return NotFound();

        var prerequisites = await _db.TaskDependencies
            .AsNoTracking()
            .Where(d => d.TaskId == taskId)
            .OrderBy(d => d.DependencyId)
            .Select(d => new
            {
                d.DependencyId,
                d.TaskId,
                d.DependsOnTaskId,
                d.DependencyType,
                DependsOnTaskName = d.DependsOnTask.TaskName,
                DependsOnStatus = d.DependsOnTask.Status,
                DependsOnCompletion = d.DependsOnTask.CompletionPercentage,
                d.CreatedAt
            })
            .ToListAsync(cancellationToken);

        var dependents = await _db.TaskDependencies
            .AsNoTracking()
            .Where(d => d.DependsOnTaskId == taskId)
            .OrderBy(d => d.DependencyId)
            .Select(d => new
            {
                d.DependencyId,
                d.TaskId,
                BlockedTaskName = d.Task.TaskName,
                BlockedTaskStatus = d.Task.Status,
                d.DependencyType,
                d.CreatedAt
            })
            .ToListAsync(cancellationToken);

        return Ok(new { items = prerequisites, prerequisites, dependents });
    }

    [HttpPost]
    [Authorize(Roles = "Supervisor,Manager,CEO,Admin")]
    public async Task<IActionResult> AddDependency(
        int taskId,
        [FromBody] AddTaskDependencyRequest request,
        CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();
        if (request == null || request.DependsOnTaskId <= 0)
            return BadRequest(new { message = "DependsOnTaskId is required." });
        if (taskId == request.DependsOnTaskId)
            return BadRequest(new { message = "A task cannot depend on itself." });
        if (!await _taskService.CanAccessTaskAsync(taskId, userId.Value)) return NotFound();

        var bothExistInCompany = await _db.Tasks.CountAsync(
            t => (t.TaskId == taskId || t.TaskId == request.DependsOnTaskId) && t.Project.CompanyId == companyId.Value,
            cancellationToken) == 2;
        if (!bothExistInCompany)
            return NotFound(new { message = "Target prerequisite task was not found in your company." });

        if (await _db.TaskDependencies.AnyAsync(
            d => d.TaskId == taskId && d.DependsOnTaskId == request.DependsOnTaskId, cancellationToken))
            return Conflict(new { message = "This task dependency already exists." });

        // Detect cycle: does dependsOnTaskId transitively depend on taskId?
        var allEdges = await _db.TaskDependencies
            .AsNoTracking()
            .Where(d => d.Task.Project.CompanyId == companyId.Value)
            .Select(d => new { d.TaskId, d.DependsOnTaskId })
            .ToListAsync(cancellationToken);

        var adjacency = allEdges
            .GroupBy(e => e.TaskId)
            .ToDictionary(g => g.Key, g => g.Select(x => x.DependsOnTaskId).ToList());

        var visited = new HashSet<int>();
        var queue = new Queue<int>();
        queue.Enqueue(request.DependsOnTaskId);
        while (queue.Count > 0)
        {
            var current = queue.Dequeue();
            if (current == taskId)
                return Conflict(new { message = "Adding this dependency would create a circular dependency cycle." });
            if (!visited.Add(current)) continue;
            if (adjacency.TryGetValue(current, out var nexts))
            {
                foreach (var n in nexts)
                    if (!visited.Contains(n)) queue.Enqueue(n);
            }
        }

        var dep = new TaskDependency
        {
            TaskId = taskId,
            DependsOnTaskId = request.DependsOnTaskId,
            DependencyType = request.DependencyType <= 3 ? request.DependencyType : (byte)0,
            CreatedAt = DateTime.UtcNow
        };
        _db.TaskDependencies.Add(dep);
        await _db.SaveChangesAsync(cancellationToken);

        return CreatedAtAction(nameof(GetDependencies), new { taskId }, new
        {
            dep.DependencyId,
            dep.TaskId,
            dep.DependsOnTaskId,
            dep.DependencyType,
            dep.CreatedAt
        });
    }

    [HttpDelete("{dependencyId:int}")]
    [Authorize(Roles = "Supervisor,Manager,CEO,Admin")]
    public async Task<IActionResult> DeleteDependency(int taskId, int dependencyId, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();
        if (!await _taskService.CanAccessTaskAsync(taskId, userId.Value)) return NotFound();

        var dep = await _db.TaskDependencies
            .FirstOrDefaultAsync(d => d.DependencyId == dependencyId && d.TaskId == taskId, cancellationToken);
        if (dep == null) return NotFound();

        _db.TaskDependencies.Remove(dep);
        await _db.SaveChangesAsync(cancellationToken);
        return NoContent();
    }
}

public sealed record AddTaskDependencyRequest(int DependsOnTaskId, byte DependencyType = 0);

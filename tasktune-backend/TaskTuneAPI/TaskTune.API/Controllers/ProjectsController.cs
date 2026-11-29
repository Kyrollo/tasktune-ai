using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class ProjectsController : BaseApiController
{
    private readonly TaskTuneDbContext _db;
    public ProjectsController(TaskTuneDbContext db) => _db = db;

    [HttpGet]
    public async Task<IActionResult> GetProjects([FromQuery] int page = 1, [FromQuery] int pageSize = 10)
    {
        var companyId = GetCurrentCompanyId();
        var userId = GetCurrentUserId();
        if (companyId == null || userId == null) return Unauthorized();
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 100);

        var query = _db.Projects.Where(p => p.CompanyId == companyId.Value);
        var role = GetCurrentRole();
        if (string.Equals(role, "Employee", StringComparison.OrdinalIgnoreCase))
        {
            query = query.Where(p => p.ManagerId == userId.Value ||
                p.Tasks.Any(t => t.AssignedTo == userId.Value || t.CreatedBy == userId.Value));
        }

        var total = await query.CountAsync();
        var items = await query.OrderByDescending(p => p.CreatedAt)
            .Skip((page - 1) * pageSize).Take(pageSize)
            .Select(p => new
            {
                p.ProjectId, p.ProjectName, p.Description, p.Status, p.ManagerId,
                ManagerName = p.Manager != null ? (p.Manager.FullName ?? (p.Manager.FirstName + " " + p.Manager.LastName)) : "",
                p.StartDate, p.EndDate, p.CreatedAt,
                TaskCount = p.Tasks.Count(),
                CompletedTaskCount = p.Tasks.Count(t => t.Status == 2)
            }).ToListAsync();
        return Ok(new { items, totalCount = total });
    }

    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetProject(int id)
    {
        var companyId = GetCurrentCompanyId();
        var userId = GetCurrentUserId();
        if (companyId == null || userId == null) return Unauthorized();

        var project = await _db.Projects.Include(p => p.Manager)
            .Include(p => p.Tasks).ThenInclude(t => t.AssignedToNavigation)
            .FirstOrDefaultAsync(p => p.ProjectId == id && p.CompanyId == companyId.Value);
        if (project == null) return NotFound();

        if (string.Equals(GetCurrentRole(), "Employee", StringComparison.OrdinalIgnoreCase) &&
            project.ManagerId != userId.Value &&
            !project.Tasks.Any(t => t.AssignedTo == userId.Value || t.CreatedBy == userId.Value))
        {
            return NotFound();
        }

        return Ok(new
        {
            project.ProjectId, project.ProjectName, project.Description, project.Status,
            project.CompanyId, project.ManagerId,
            ManagerName = project.Manager != null ? (project.Manager.FullName ?? (project.Manager.FirstName + " " + project.Manager.LastName)) : "",
            project.StartDate, project.EndDate, project.CreatedAt,
            Tasks = project.Tasks.OrderBy(t => t.DueDate).ThenByDescending(t => t.Priority)
                .Select(t => new
                {
                    t.TaskId, t.TaskName, t.Description, t.Status, t.Priority, t.AssignedTo,
                    AssignedToName = t.AssignedToNavigation != null
                        ? (t.AssignedToNavigation.FullName ?? (t.AssignedToNavigation.FirstName + " " + t.AssignedToNavigation.LastName))
                        : null,
                    t.DueDate, t.StartDate, t.CompletionPercentage
                })
        });
    }

    [HttpPost]
    [Authorize(Roles = "Supervisor,Manager,CEO,Admin")]
    public async Task<IActionResult> CreateProject([FromBody] CreateProjectDto dto)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();
        if (string.IsNullOrWhiteSpace(dto.ProjectName) || dto.ProjectName.Trim().Length > 255)
            return BadRequest(new { message = "Project name is required and must not exceed 255 characters." });
        if (dto.StartDate > dto.EndDate)
            return BadRequest(new { message = "Project start date cannot be later than end date." });
        if (!await _db.Users.AnyAsync(u => u.UserId == dto.ManagerId && u.IsActive))
            return BadRequest(new { message = "An active company manager is required." });

        var project = new Project
        {
            CompanyId = companyId.Value, ProjectName = dto.ProjectName.Trim(), Description = dto.Description,
            ManagerId = dto.ManagerId, StartDate = dto.StartDate, EndDate = dto.EndDate,
            Status = dto.Status is <= 3 ? dto.Status.Value : (byte)1, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
        };
        _db.Projects.Add(project);
        await _db.SaveChangesAsync();
        return CreatedAtAction(nameof(GetProject), new { id = project.ProjectId },
            new { project.ProjectId, project.ProjectName, project.Status, project.CompanyId, project.ManagerId, project.StartDate, project.EndDate });
    }

    [HttpPut("{id:int}")]
    [Authorize(Roles = "Supervisor,Manager,CEO,Admin")]
    public async Task<IActionResult> UpdateProject(int id, [FromBody] CreateProjectDto dto)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();
        var project = await _db.Projects.FirstOrDefaultAsync(p =>
            p.ProjectId == id && p.CompanyId == companyId.Value);
        if (project == null) return NotFound();
        if (string.IsNullOrWhiteSpace(dto.ProjectName) || dto.ProjectName.Trim().Length > 255)
            return BadRequest(new { message = "Project name is required and must not exceed 255 characters." });
        if (dto.StartDate > dto.EndDate)
            return BadRequest(new { message = "Project start date cannot be later than end date." });
        if (!await _db.Users.AnyAsync(u => u.UserId == dto.ManagerId && u.IsActive))
            return BadRequest(new { message = "An active company manager is required." });

        project.ProjectName = dto.ProjectName.Trim();
        project.Description = dto.Description;
        project.ManagerId = dto.ManagerId;
        project.StartDate = dto.StartDate;
        project.EndDate = dto.EndDate;
        if (dto.Status is <= 3) project.Status = dto.Status.Value;
        project.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        return Ok(new { project.ProjectId, project.ProjectName, project.Status, project.ManagerId, project.StartDate, project.EndDate });
    }

    [HttpDelete("{id:int}")]
    [Authorize(Roles = "Supervisor,Manager,CEO,Admin")]
    public async Task<IActionResult> DeleteProject(int id)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();
        var project = await _db.Projects.FirstOrDefaultAsync(p =>
            p.ProjectId == id && p.CompanyId == companyId.Value);
        if (project == null) return NotFound();
        if (await _db.Tasks.AnyAsync(t => t.ProjectId == id))
            return Conflict(new { message = "Delete or reassign all project tasks before deleting this project." });

        _db.Projects.Remove(project);
        await _db.SaveChangesAsync();
        return NoContent();
    }
}

public record CreateProjectDto(string ProjectName, string? Description, int ManagerId, DateOnly StartDate, DateOnly EndDate, byte? Status = null);

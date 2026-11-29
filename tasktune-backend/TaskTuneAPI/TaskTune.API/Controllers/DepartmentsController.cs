using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class DepartmentsController : BaseApiController
{
    private readonly TaskTuneDbContext _db;

    public DepartmentsController(TaskTuneDbContext db) => _db = db;

    [HttpGet]
    public async Task<IActionResult> GetDepartments()
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var items = await _db.Departments
            .Where(d => d.CompanyId == companyId.Value)
            .OrderBy(d => d.DepartmentName)
            .Select(d => new
            {
                d.DepartmentId,
                d.DepartmentName,
                d.Description,
                d.ParentDepartmentId,
                UsersCount = d.Users.Count(u => u.IsActive),
                d.CreatedAt,
                d.UpdatedAt
            })
            .ToListAsync();

        return Ok(new { items });
    }

    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetDepartment(int id)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var dept = await _db.Departments
            .Where(d => d.DepartmentId == id && d.CompanyId == companyId.Value)
            .Select(d => new
            {
                d.DepartmentId,
                d.CompanyId,
                d.DepartmentName,
                d.Description,
                d.ParentDepartmentId,
                d.CreatedAt,
                d.UpdatedAt,
                UsersCount = d.Users.Count(u => u.IsActive)
            })
            .FirstOrDefaultAsync();

        if (dept == null) return NotFound();
        return Ok(dept);
    }

    [HttpPost]
    [Authorize(Roles = "Admin,CEO,HR,Manager")]
    public async Task<IActionResult> CreateDepartment([FromBody] CreateDepartmentDto dto)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();
        if (string.IsNullOrWhiteSpace(dto.DepartmentName) || dto.DepartmentName.Trim().Length > 150)
            return BadRequest(new { message = "Department name is required and must not exceed 150 characters." });

        var departmentName = dto.DepartmentName.Trim();
        if (await _db.Departments.AnyAsync(d => d.DepartmentName == departmentName))
            return Conflict(new { message = "A department with this name already exists." });

        if (dto.ParentDepartmentId.HasValue &&
            !await _db.Departments.AnyAsync(d => d.DepartmentId == dto.ParentDepartmentId.Value && d.CompanyId == companyId.Value))
            return BadRequest(new { message = "Parent department was not found in your company." });

        var dept = new Department
        {
            CompanyId = companyId.Value,
            DepartmentName = departmentName,
            Description = dto.Description?.Trim(),
            ParentDepartmentId = dto.ParentDepartmentId,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };
        _db.Departments.Add(dept);
        await _db.SaveChangesAsync();
        return CreatedAtAction(nameof(GetDepartment), new { id = dept.DepartmentId }, new
        {
            dept.DepartmentId,
            dept.DepartmentName,
            dept.Description,
            dept.ParentDepartmentId
        });
    }

    [HttpPut("{id:int}")]
    [Authorize(Roles = "Admin,CEO,HR,Manager")]
    public async Task<IActionResult> UpdateDepartment(int id, [FromBody] UpdateDepartmentDto dto)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var dept = await _db.Departments
            .FirstOrDefaultAsync(d => d.DepartmentId == id && d.CompanyId == companyId.Value);
        if (dept == null) return NotFound();
        if (string.IsNullOrWhiteSpace(dto.DepartmentName) || dto.DepartmentName.Trim().Length > 150)
            return BadRequest(new { message = "Department name is required and must not exceed 150 characters." });

        var departmentName = dto.DepartmentName.Trim();
        if (await _db.Departments.AnyAsync(d => d.DepartmentId != id && d.DepartmentName == departmentName))
            return Conflict(new { message = "A department with this name already exists." });

        if (dto.ParentDepartmentId.HasValue)
        {
            if (dto.ParentDepartmentId.Value == id)
                return BadRequest(new { message = "A department cannot be its own parent." });

            var all = await _db.Departments.Where(d => d.CompanyId == companyId.Value)
                .Select(d => new { d.DepartmentId, d.ParentDepartmentId })
                .ToDictionaryAsync(d => d.DepartmentId, d => d.ParentDepartmentId);

            if (!all.ContainsKey(dto.ParentDepartmentId.Value))
                return BadRequest(new { message = "Parent department was not found in your company." });

            int? cursor = dto.ParentDepartmentId.Value;
            var guard = 0;
            while (cursor.HasValue && guard++ < 100)
            {
                if (cursor.Value == id)
                    return Conflict(new { message = "Cannot create a circular department hierarchy." });
                cursor = all.GetValueOrDefault(cursor.Value);
            }
        }

        dept.DepartmentName = departmentName;
        dept.Description = dto.Description?.Trim();
        dept.ParentDepartmentId = dto.ParentDepartmentId;
        dept.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        return Ok(new { dept.DepartmentId, dept.DepartmentName, dept.Description, dept.ParentDepartmentId });
    }

    [HttpDelete("{id:int}")]
    [Authorize(Roles = "Admin")]
    public async Task<IActionResult> DeleteDepartment(int id)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var dept = await _db.Departments
            .FirstOrDefaultAsync(d => d.DepartmentId == id && d.CompanyId == companyId.Value);
        if (dept == null) return NotFound();

        if (await _db.Users.AnyAsync(u => u.DepartmentId == id) ||
            await _db.Positions.AnyAsync(p => p.DepartmentId == id) ||
            await _db.Departments.AnyAsync(d => d.ParentDepartmentId == id))
        {
            return Conflict(new { message = "Reassign users, positions, and sub-departments before deleting this department." });
        }

        _db.Departments.Remove(dept);
        await _db.SaveChangesAsync();
        return NoContent();
    }
}

public record CreateDepartmentDto(string DepartmentName, string? Description, int? ParentDepartmentId = null);
public record UpdateDepartmentDto(string DepartmentName, string? Description, int? ParentDepartmentId = null);

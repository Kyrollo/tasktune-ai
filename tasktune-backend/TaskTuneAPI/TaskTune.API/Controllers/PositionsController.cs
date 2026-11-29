using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class PositionsController : BaseApiController
{
    private readonly TaskTuneDbContext _db;

    public PositionsController(TaskTuneDbContext db) => _db = db;

    [HttpGet]
    public async Task<IActionResult> GetPositions()
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var items = await _db.Positions
            .Where(p => p.CompanyId == companyId.Value)
            .Include(p => p.Department)
            .OrderBy(p => p.HierarchyLevel)
            .ThenBy(p => p.PositionTitle)
            .Select(p => new
            {
                p.PositionId,
                p.DepartmentId,
                p.PositionTitle,
                p.HierarchyLevel,
                p.Responsibilities,
                p.ReportsToPositionId,
                p.CreatedAt,
                p.UpdatedAt,
                DepartmentName = p.Department != null ? p.Department.DepartmentName : "Company-Wide"
            })
            .ToListAsync();

        return Ok(new { items });
    }

    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetPosition(int id)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var pos = await _db.Positions
            .Where(p => p.PositionId == id && p.CompanyId == companyId.Value)
            .Include(p => p.Department)
            .Select(p => new
            {
                p.PositionId,
                p.CompanyId,
                p.DepartmentId,
                p.PositionTitle,
                p.HierarchyLevel,
                p.Responsibilities,
                p.ReportsToPositionId,
                p.CreatedAt,
                p.UpdatedAt,
                DepartmentName = p.Department != null ? p.Department.DepartmentName : "Company-Wide"
            })
            .FirstOrDefaultAsync();

        if (pos == null) return NotFound();
        return Ok(pos);
    }

    [HttpPost]
    [Authorize(Roles = "Admin,CEO,HR,Manager")]
    public async Task<IActionResult> CreatePosition([FromBody] CreatePositionDto dto)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        if (string.IsNullOrWhiteSpace(dto.PositionTitle) || dto.PositionTitle.Trim().Length > 150 ||
            (dto.DepartmentId.HasValue && !await _db.Departments.AnyAsync(d => d.DepartmentId == dto.DepartmentId.Value && d.CompanyId == companyId.Value)) ||
            (dto.ReportsToPositionId.HasValue && !await _db.Positions.AnyAsync(p =>
                p.PositionId == dto.ReportsToPositionId.Value && p.CompanyId == companyId.Value)))
        {
            return BadRequest(new { message = "Position title, department, and reporting position must be valid within your company." });
        }

        var pos = new Position
        {
            CompanyId = companyId.Value,
            DepartmentId = dto.DepartmentId,
            PositionTitle = dto.PositionTitle.Trim(),
            HierarchyLevel = Math.Clamp(dto.HierarchyLevel, 1, 20),
            Responsibilities = dto.Responsibilities?.Trim(),
            ReportsToPositionId = dto.ReportsToPositionId,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };
        _db.Positions.Add(pos);
        await _db.SaveChangesAsync();
        return CreatedAtAction(nameof(GetPosition), new { id = pos.PositionId }, new
        {
            pos.PositionId,
            pos.PositionTitle,
            pos.DepartmentId,
            pos.HierarchyLevel,
            pos.ReportsToPositionId
        });
    }

    [HttpPut("{id:int}")]
    [Authorize(Roles = "Admin,CEO,HR,Manager")]
    public async Task<IActionResult> UpdatePosition(int id, [FromBody] UpdatePositionDto dto)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var pos = await _db.Positions
            .FirstOrDefaultAsync(p => p.PositionId == id && p.CompanyId == companyId.Value);
        if (pos == null) return NotFound();

        if (string.IsNullOrWhiteSpace(dto.PositionTitle) || dto.PositionTitle.Trim().Length > 150 ||
            (dto.DepartmentId.HasValue && !await _db.Departments.AnyAsync(d => d.DepartmentId == dto.DepartmentId.Value && d.CompanyId == companyId.Value)))
        {
            return BadRequest(new { message = "Position title and department must be valid within your company." });
        }

        if (dto.ReportsToPositionId.HasValue)
        {
            if (dto.ReportsToPositionId.Value == id)
                return BadRequest(new { message = "A position cannot report to itself." });

            var all = await _db.Positions.Where(p => p.CompanyId == companyId.Value)
                .Select(p => new { p.PositionId, p.ReportsToPositionId })
                .ToDictionaryAsync(p => p.PositionId, p => p.ReportsToPositionId);

            if (!all.ContainsKey(dto.ReportsToPositionId.Value))
                return BadRequest(new { message = "Reporting position was not found in your company." });

            int? cursor = dto.ReportsToPositionId.Value;
            var guard = 0;
            while (cursor.HasValue && guard++ < 100)
            {
                if (cursor.Value == id)
                    return Conflict(new { message = "Cannot create a circular reporting line." });
                cursor = all.GetValueOrDefault(cursor.Value);
            }
        }

        pos.DepartmentId = dto.DepartmentId;
        pos.PositionTitle = dto.PositionTitle.Trim();
        pos.HierarchyLevel = Math.Clamp(dto.HierarchyLevel, 1, 20);
        pos.Responsibilities = dto.Responsibilities?.Trim();
        pos.ReportsToPositionId = dto.ReportsToPositionId;
        pos.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        return Ok(new { pos.PositionId, pos.PositionTitle, pos.DepartmentId, pos.HierarchyLevel, pos.ReportsToPositionId });
    }

    [HttpDelete("{id:int}")]
    [Authorize(Roles = "Admin")]
    public async Task<IActionResult> DeletePosition(int id)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var pos = await _db.Positions
            .FirstOrDefaultAsync(p => p.PositionId == id && p.CompanyId == companyId.Value);
        if (pos == null) return NotFound();

        if (await _db.Users.AnyAsync(u => u.PositionId == id) ||
            await _db.Positions.AnyAsync(p => p.ReportsToPositionId == id))
        {
            return Conflict(new { message = "Reassign users and reporting lines before deleting this position." });
        }

        _db.Positions.Remove(pos);
        await _db.SaveChangesAsync();
        return NoContent();
    }
}

public record CreatePositionDto(string PositionTitle, int? DepartmentId, int HierarchyLevel, string? Responsibilities, int? ReportsToPositionId);
public record UpdatePositionDto(string PositionTitle, int? DepartmentId, int HierarchyLevel, string? Responsibilities, int? ReportsToPositionId);

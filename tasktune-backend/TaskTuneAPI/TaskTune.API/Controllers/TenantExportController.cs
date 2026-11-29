using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Support;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/tenant-export")]
[Authorize(Roles = "CEO,Admin")]
public sealed class TenantExportController : BaseApiController
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = true
    };

    private readonly TaskTuneDbContext _db;

    public TenantExportController(TaskTuneDbContext db) => _db = db;

    [HttpGet("history")]
    public async Task<IActionResult> GetHistory(CancellationToken cancellationToken)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var items = await _db.TenantDataExportRequests
            .AsNoTracking()
            .Where(r => r.CompanyId == companyId.Value)
            .OrderByDescending(r => r.CreatedAt)
            .Take(25)
            .Select(r => new
            {
                r.ExportRequestId,
                r.RequestedByUserId,
                r.Status,
                r.Format,
                r.FileSizeBytes,
                r.Sha256Hex,
                r.CreatedAt,
                r.CompletedAt
            })
            .ToListAsync(cancellationToken);

        return Ok(new { items });
    }

    [HttpPost("download")]
    public async Task<IActionResult> DownloadExport(CancellationToken cancellationToken)
    {
        var companyId = GetCurrentCompanyId();
        var userId = GetCurrentUserId();
        if (companyId == null || userId == null) return Unauthorized();

        var company = await _db.Companies.AsNoTracking()
            .Where(c => c.CompanyId == companyId.Value)
            .Select(c => new
            {
                c.CompanyId,
                c.CompanyName,
                c.Status,
                c.AiSuspended,
                SettingsJson = AIConfigurationStore.SanitizeCompanySettingsJson(c.SettingsJson),
                c.CreatedAt,
                c.UpdatedAt
            })
            .SingleOrDefaultAsync(cancellationToken);
        if (company == null) return NotFound();

        var departments = await _db.Departments.AsNoTracking()
            .Where(d => d.CompanyId == companyId.Value)
            .Select(d => new { d.DepartmentId, d.DepartmentName, d.Description, d.ParentDepartmentId, d.CreatedAt })
            .ToListAsync(cancellationToken);

        var positions = await _db.Positions.AsNoTracking()
            .Where(p => p.CompanyId == companyId.Value)
            .Select(p => new { p.PositionId, p.DepartmentId, p.PositionTitle, p.HierarchyLevel, p.ReportsToPositionId, p.CreatedAt })
            .ToListAsync(cancellationToken);

        // Explicitly exclude PasswordHash and RefreshToken secrets from tenant export.
        var users = await _db.Users.AsNoTracking()
            .Where(u => u.CompanyId == companyId.Value)
            .Select(u => new
            {
                u.UserId,
                u.Email,
                u.FirstName,
                u.LastName,
                u.FullName,
                u.Role,
                u.DepartmentId,
                u.PositionId,
                u.IsActive,
                u.LastLogin,
                u.CreatedAt
            })
            .ToListAsync(cancellationToken);

        var projects = await _db.Projects.AsNoTracking()
            .Where(p => p.CompanyId == companyId.Value)
            .Select(p => new { p.ProjectId, p.ProjectName, p.Description, p.ManagerId, p.Status, p.StartDate, p.EndDate, p.CreatedAt })
            .ToListAsync(cancellationToken);

        var tasks = await _db.Tasks.AsNoTracking()
            .Where(t => t.Project.CompanyId == companyId.Value)
            .Select(t => new
            {
                t.TaskId,
                t.ProjectId,
                t.TaskName,
                t.Description,
                t.Priority,
                t.Status,
                t.AssignedTo,
                t.CreatedBy,
                t.StartDate,
                t.DueDate,
                t.CompletionPercentage,
                t.CreatedAt
            })
            .ToListAsync(cancellationToken);

        var evaluations = await _db.Evaluations.AsNoTracking()
            .Where(e => e.EvaluatedUser.CompanyId == companyId.Value)
            .Select(e => new
            {
                e.EvaluationId,
                e.TaskId,
                e.EvaluatedUserId,
                e.EvaluatorId,
                e.OverallScore,
                e.QualityScore,
                e.TimelinessScore,
                e.CollaborationScore,
                e.ManualFeedback,
                e.Status,
                e.CreatedAt
            })
            .ToListAsync(cancellationToken);

        var reports = await _db.Reports.AsNoTracking()
            .Where(r => r.CompanyId == companyId.Value)
            .Select(r => new { r.ReportId, r.ReportType, r.ReportPeriodStart, r.ReportPeriodEnd, r.GeneratedBy, r.GeneratedAt, r.MetadataJson })
            .ToListAsync(cancellationToken);

        var invoices = await _db.BillingInvoices.AsNoTracking()
            .Where(i => i.CompanyId == companyId.Value)
            .Select(i => new { i.InvoiceId, i.InvoiceNumber, i.Status, i.AmountCents, i.Currency, i.PlanCode, i.BillingInterval, i.IssuedAt, i.PaidAt })
            .ToListAsync(cancellationToken);

        byte[] zipBytes;
        using (var ms = new MemoryStream())
        {
            using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
            {
                WriteJsonEntry(zip, "company.json", company);
                WriteJsonEntry(zip, "departments.json", departments);
                WriteJsonEntry(zip, "positions.json", positions);
                WriteJsonEntry(zip, "users.json", users);
                WriteJsonEntry(zip, "projects.json", projects);
                WriteJsonEntry(zip, "tasks.json", tasks);
                WriteJsonEntry(zip, "evaluations.json", evaluations);
                WriteJsonEntry(zip, "reports.json", reports);
                WriteJsonEntry(zip, "billing_invoices.json", invoices);
            }
            zipBytes = ms.ToArray();
        }

        var sha256 = Convert.ToHexString(SHA256.HashData(zipBytes)).ToLowerInvariant();
        var now = DateTime.UtcNow;

        _db.TenantDataExportRequests.Add(new TenantDataExportRequest
        {
            CompanyId = companyId.Value,
            RequestedByUserId = userId.Value,
            Status = "Completed",
            Format = "zip",
            FileSizeBytes = zipBytes.LongLength,
            Sha256Hex = sha256,
            CreatedAt = now,
            CompletedAt = now
        });
        await _db.SaveChangesAsync(cancellationToken);

        await AuditLogWriter.WriteAsync(_db, HttpContext, userId, action: "EXPORT",
            resourceType: "TenantDataExport", resourceId: companyId.Value,
            after: new { bytes = zipBytes.LongLength, sha256 });

        return File(zipBytes, "application/zip", $"tasktune-tenant-{companyId.Value}-export-{now:yyyyMMddHHmmss}.zip");
    }

    private static void WriteJsonEntry(ZipArchive zip, string entryName, object data)
    {
        var entry = zip.CreateEntry(entryName, CompressionLevel.Optimal);
        using var writer = new StreamWriter(entry.Open(), Encoding.UTF8);
        writer.Write(JsonSerializer.Serialize(data, JsonOptions));
    }
}

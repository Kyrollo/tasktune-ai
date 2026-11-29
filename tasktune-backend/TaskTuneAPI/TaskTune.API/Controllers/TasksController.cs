using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.API.Support;
using TaskTune.Application.DTOs.Tasks;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class TasksController : BaseApiController
{
    private readonly ITaskService _taskService;
    private readonly TaskTuneDbContext _db;
    private readonly IConfiguration _configuration;
    private readonly TenantAiQuotaReservationService _quota;
    private readonly IHttpClientFactory _httpClientFactory;

    public TasksController(
        ITaskService taskService,
        TaskTuneDbContext db,
        IConfiguration configuration,
        TenantAiQuotaReservationService quota,
        IHttpClientFactory httpClientFactory)
    {
        _taskService = taskService;
        _db = db;
        _configuration = configuration;
        _quota = quota;
        _httpClientFactory = httpClientFactory;
    }

    [HttpGet]
    public async Task<IActionResult> GetTasks([FromQuery] int page = 1, [FromQuery] int pageSize = 25)
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 100);
        return Ok(await _taskService.GetTasksAsync(userId.Value, page, pageSize));
    }

    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetTask(int id)
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();
        var task = await _taskService.GetByIdAsync(id, userId.Value);
        if (task == null) return NotFound();
        return Ok(task);
    }

    [HttpPost]
    [Authorize(Roles = "Supervisor,Manager,CEO,Admin")]
    public async Task<IActionResult> CreateTask([FromBody] CreateTaskDto dto)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();
        if (string.IsNullOrWhiteSpace(dto.TaskName) || dto.TaskName.Trim().Length > 255)
            return BadRequest(new { message = "Task name is required and must not exceed 255 characters." });
        if (dto.StartDate > dto.DueDate)
            return BadRequest(new { message = "Task start date cannot be later than due date." });
        if (dto.Priority > 3)
            return BadRequest(new { message = "Priority must be between 0 (Low) and 3 (Critical)." });
        if (!await _db.Projects.AnyAsync(p => p.ProjectId == dto.ProjectId && p.CompanyId == companyId.Value) ||
            !await _db.Users.AnyAsync(u => u.UserId == dto.AssignedTo && u.CompanyId == companyId.Value && u.IsActive))
            return BadRequest(new { message = "The selected project and assignee must belong to your company." });

        var task = await _taskService.CreateAsync(dto, userId.Value);
        await AuditLogWriter.WriteAsync(
            _db,
            HttpContext,
            userId,
            action: "CREATE",
            resourceType: "Task",
            resourceId: task.TaskId,
            after: task);
        return CreatedAtAction(nameof(GetTask), new { id = task.TaskId }, task);
    }

    [HttpPut("{id:int}")]
    [Authorize(Roles = "Supervisor,Manager,CEO,Admin")]
    public async Task<IActionResult> UpdateTask(int id, [FromBody] CreateTaskDto dto)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();
        var before = await _taskService.GetByIdAsync(id, userId.Value);
        if (before == null) return NotFound();
        if (string.IsNullOrWhiteSpace(dto.TaskName) || dto.TaskName.Trim().Length > 255)
            return BadRequest(new { message = "Task name is required and must not exceed 255 characters." });
        if (dto.StartDate > dto.DueDate)
            return BadRequest(new { message = "Task start date cannot be later than due date." });
        if (dto.Priority > 3)
            return BadRequest(new { message = "Priority must be between 0 (Low) and 3 (Critical)." });
        if (!await _db.Projects.AnyAsync(p => p.ProjectId == dto.ProjectId && p.CompanyId == companyId.Value) ||
            !await _db.Users.AnyAsync(u => u.UserId == dto.AssignedTo && u.CompanyId == companyId.Value && u.IsActive))
            return BadRequest(new { message = "The selected project and assignee must belong to your company." });

        var task = await _taskService.UpdateAsync(id, dto, userId.Value);
        if (task == null) return NotFound();
        await AuditLogWriter.WriteAsync(
            _db,
            HttpContext,
            userId,
            action: "UPDATE",
            resourceType: "Task",
            resourceId: id,
            before: before,
            after: task);
        return Ok(task);
    }

    [HttpDelete("{id:int}")]
    [Authorize(Roles = "Supervisor,Manager,CEO,Admin")]
    public async Task<IActionResult> DeleteTask(int id)
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();
        var before = await _taskService.GetByIdAsync(id, userId.Value);
        if (before == null) return NotFound();

        if (await _db.TaskProgresses.AnyAsync(p => p.TaskId == id) ||
            await _db.TaskAttachments.AnyAsync(a => a.TaskId == id) ||
            await _db.Evaluations.AnyAsync(e => e.TaskId == id) ||
            await _db.Bugs.AnyAsync(b => b.TaskId == id) ||
            await _db.TaskDependencies.AnyAsync(d => d.TaskId == id || d.DependsOnTaskId == id))
        {
            return Conflict(new { message = "Cannot delete a task that has progress history, attachments, evaluations, bugs, or dependencies." });
        }

        if (!await _taskService.DeleteAsync(id, userId.Value)) return NotFound();
        await AuditLogWriter.WriteAsync(
            _db,
            HttpContext,
            userId,
            action: "DELETE",
            resourceType: "Task",
            resourceId: id,
            before: before,
            after: null);
        return NoContent();
    }

    [HttpGet("{id:int}/progress")]
    public async Task<IActionResult> GetProgress(int id)
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();
        if (await _taskService.GetByIdAsync(id, userId.Value) == null) return NotFound();
        return Ok(await _taskService.GetProgressAsync(id, userId.Value));
    }

    [HttpPost("{id:int}/progress")]
    public async Task<IActionResult> SubmitProgress(int id, [FromBody] SubmitProgressDto dto)
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();
        if (dto.CompletionPercentage > 100)
            return BadRequest(new { message = "Completion percentage must be between 0 and 100." });
        if (!await _taskService.SubmitProgressAsync(id, dto, userId.Value)) return NotFound();
        await AuditLogWriter.WriteAsync(
            _db,
            HttpContext,
            userId,
            action: "CREATE",
            resourceType: "Task_Progress",
            resourceId: id,
            after: new
            {
                taskId = id,
                dto.CompletionPercentage,
                dto.Notes,
                dto.Blockers
            });
        return Ok(new { message = "Progress submitted." });
    }

    [HttpGet("{id:int}/guidance")]
    public async Task<IActionResult> GetGuidance(int id)
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();
        if (await _taskService.GetByIdAsync(id, userId.Value) == null) return NotFound();

        var latest = await _db.AIActionsLogs
            .Where(a => a.ActionType == 1 && a.TaskId == id)
            .OrderByDescending(a => a.Timestamp)
            .Select(a => a.OutputData)
            .FirstOrDefaultAsync();

        return Ok(ParseOutput(latest) ?? new { guidance_text = "", suggested_subtasks = Array.Empty<string>() });
    }

    [HttpPut("{id:int}/guidance")]
    public async Task<IActionResult> UpdateGuidance(int id, [FromBody] UpdateTaskGuidanceRequest dto)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();
        if (dto == null) return BadRequest(new { message = "Guidance payload is required." });

        var visible = await _taskService.GetByIdAsync(id, userId.Value);
        if (visible == null) return NotFound();

        var task = await _db.Tasks.FirstOrDefaultAsync(t => t.TaskId == id);
        if (task == null) return NotFound();

        var normalized = new
        {
            guidance_text = dto.GuidanceText?.Trim() ?? "",
            estimated_time = dto.EstimatedTime?.Trim() ?? "",
            definition_of_done = dto.DefinitionOfDone?.Trim() ?? "",
            suggested_subtasks = (dto.SuggestedSubtasks ?? []).Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim()).ToList(),
            task_breakdown = (dto.TaskBreakdown ?? []).Select(p => new
            {
                task = p.Task?.Trim() ?? "",
                priority = string.IsNullOrWhiteSpace(p.Priority) ? "medium" : p.Priority.Trim().ToLowerInvariant(),
                subtasks = (p.Subtasks ?? []).Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim()).ToList()
            }).Where(p => !string.IsNullOrWhiteSpace(p.task)).ToList(),
            risk_factors = (dto.RiskFactors ?? []).Where(r => !string.IsNullOrWhiteSpace(r)).Select(r => r.Trim()).ToList(),
            resources = (dto.Resources ?? []).Where(r => !string.IsNullOrWhiteSpace(r)).Select(r => r.Trim()).ToList(),
            success_criteria = new
            {
                deliverables = (dto.SuccessCriteria?.Deliverables ?? []).Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x.Trim()).ToList(),
                quality_indicators = (dto.SuccessCriteria?.QualityIndicators ?? []).Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x.Trim()).ToList(),
                completion_checklist = (dto.SuccessCriteria?.CompletionChecklist ?? []).Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x.Trim()).ToList()
            },
            edited_by_user = true
        };

        if (!string.IsNullOrWhiteSpace(dto.DefinitionOfDone))
        {
            task.DefinitionOfDone = dto.DefinitionOfDone.Trim();
            task.UpdatedAt = DateTime.UtcNow;
        }

        _db.AIActionsLogs.Add(new AIActionsLog
        {
            ActionType = 1,
            TaskId = id,
            UserId = userId.Value,
            InputData = AgentServiceSecurity.RedactSensitiveFields(new { edited_by_user = true, taskId = id }),
            OutputData = JsonSerializer.Serialize(normalized),
            ModelVersion = "user_edited",
            Timestamp = DateTime.UtcNow
        });

        await _db.SaveChangesAsync();
        await AuditLogWriter.WriteAsync(
            _db,
            HttpContext,
            userId,
            action: "UPDATE",
            resourceType: "Task_Guidance",
            resourceId: id,
            after: normalized);

        return Ok(normalized);
    }

    [HttpPost("{id:int}/guidance/generate")]
    [RequiresTenantFeature("ai.task_guidance")]
    public async Task<IActionResult> GenerateGuidance(int id)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();
        if (await _taskService.GetByIdAsync(id, userId.Value) == null) return NotFound();
        var task = await _db.Tasks
            .Include(t => t.Project)
            .Include(t => t.Subtasks)
            .Include(t => t.TaskDependencyTasks)
                .ThenInclude(td => td.DependsOnTask)
            .FirstOrDefaultAsync(t => t.TaskId == id);
        if (task == null) return NotFound();

        var aiConfig = await AIConfigurationStore.LoadAsync(_db, companyId.Value, _configuration);
        var agentConfig = aiConfig.GetAgent("task_guidance");
        if (!aiConfig.Enabled || !aiConfig.Features.TaskGuidance || !agentConfig.Enabled)
            return StatusCode(503, new { message = "Task guidance is disabled in AI Control Panel." });

        var reservation = await _quota.TryReserveAsync(
            companyId.Value, userId.Value, "task_guidance", "ai.task_guidance",
            reserveTokens: Math.Max(500, agentConfig.MaxTokens), cancellationToken: HttpContext.RequestAborted);
        if (reservation.Status != AiQuotaReservationStatus.Reserved || !reservation.ReservationId.HasValue)
        {
            var err = AgentServiceSecurity.MapReservationDenied(reservation);
            return StatusCode(err.StatusCode, err.Body);
        }

        var endpointUrl = AgentServiceSecurity.ResolveFullEndpointUrl(_configuration, "task_guidance");
        var http = _httpClientFactory.CreateClient("AgentClient");
        http.Timeout = TimeSpan.FromSeconds(60);
        if (!AgentServiceSecurity.TryConfigure(http, _configuration, endpointUrl))
        {
            await _quota.ReleaseAsync(reservation.ReservationId.Value, companyId.Value, userId.Value, "task_guidance",
                agentConfig.Provider, agentConfig.Model, 0, "service_key_missing");
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Private AI agent authentication is not configured." });
        }

        object BuildPayload(string? candidateKey) => new
        {
            task_name = task.TaskName,
            description = task.Description ?? "",
            subtasks = task.Subtasks
                .OrderBy(s => s.OrderIndex)
                .Select(s => new { subtask_name = s.SubtaskName, description = s.Description ?? "", status = s.Status }),
            definition_of_done = task.DefinitionOfDone ?? "",
            due_date = task.DueDate.ToString("yyyy-MM-dd"),
            dependencies = task.TaskDependencyTasks
                .Select(td => td.DependsOnTask != null ? td.DependsOnTask.TaskName : string.Empty)
                .Where(name => !string.IsNullOrWhiteSpace(name))
                .ToList(),
            industry = task.Project?.ProjectName ?? "General",
            user_role = GetCurrentRole() ?? "Employee",
            completion_percentage = task.CompletionPercentage,
            agent_config = new
            {
                provider = agentConfig.Provider,
                provider_base_url = agentConfig.ProviderBaseUrl,
                model = agentConfig.Model,
                api_key = candidateKey,
                temperature = agentConfig.Temperature,
                max_tokens = agentConfig.MaxTokens
            }
        };

        var primaryKey = agentConfig.GetOrderedCandidateKeys().FirstOrDefault();
        var sw = Stopwatch.StartNew();
        try
        {
            var (response, usedKey, elapsedMs) = await AgentServiceSecurity.PostWithKeyFailoverAsync(
                http,
                endpointUrl,
                agentConfig,
                BuildPayload,
                (failedKey, attemptMs, errCode) => _quota.RecordKeyFailoverAttemptAsync(
                    companyId.Value, userId.Value, "task_guidance", agentConfig.Provider, agentConfig.Model,
                    attemptMs, errCode, failedKey.KeyId, failedKey.Label, failedKey.MaskedHint));
            using (response)
            {
                sw.Stop();
                if (!response.IsSuccessStatusCode)
                {
                    var rawError = await response.Content.ReadAsStringAsync();
                    await _quota.ReleaseAsync(reservation.ReservationId.Value, companyId.Value, userId.Value, "task_guidance",
                        agentConfig.Provider, agentConfig.Model, elapsedMs, $"http_{(int)response.StatusCode}",
                        usedKey.KeyId, usedKey.Label, usedKey.MaskedHint);
                    return StatusCode(502, new
                    {
                        message = AgentServiceSecurity.ExtractUpstreamErrorMessage(rawError, "AI guidance agent returned an error.")
                    });
                }

                var result = await response.Content.ReadFromJsonAsync<JsonElement>();
                var (inTok, outTok, totalTok) = AgentServiceSecurity.ExtractTokenUsage(result);
                await _quota.SettleAsync(
                    reservation.ReservationId.Value, companyId.Value, userId.Value, "task_guidance",
                    agentConfig.Provider, agentConfig.Model, inTok, outTok, totalTok, elapsedMs,
                    usedKey.KeyId, usedKey.Label, usedKey.MaskedHint);

                _db.AIActionsLogs.Add(new AIActionsLog
                {
                    ActionType = 1,
                    TaskId = id,
                    UserId = userId.Value,
                    InputData = AgentServiceSecurity.RedactSensitiveFields(BuildPayload(usedKey.MaskedHint)),
                    OutputData = JsonSerializer.Serialize(result),
                    ModelVersion = agentConfig.Model,
                    Timestamp = DateTime.UtcNow
                });
                await _db.SaveChangesAsync();
                await AuditLogWriter.WriteAsync(_db, HttpContext, userId, action: "GENERATE",
                    resourceType: "Task_Guidance", resourceId: id, after: result);
                return Ok(result);
            }
        }
        catch
        {
            sw.Stop();
            await _quota.ReleaseAsync(reservation.ReservationId.Value, companyId.Value, userId.Value, "task_guidance",
                agentConfig.Provider, agentConfig.Model, (int)sw.ElapsedMilliseconds, "transport_failure",
                primaryKey?.KeyId, primaryKey?.Label, primaryKey?.MaskedHint);
            return StatusCode(502, new { message = "Failed to reach AI guidance agent." });
        }
    }

    [HttpPost("ai-recommendation")]
    [Authorize(Roles = "Supervisor,Manager,CEO,Admin")]
    [RequiresTenantFeature("ai.task_guidance")]
    public async Task<IActionResult> GenerateTaskRecommendation([FromBody] TaskRecommendationRequest request)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var aiConfig = await AIConfigurationStore.LoadAsync(_db, companyId.Value, _configuration);
        var agentConfig = aiConfig.GetAgent("task_guidance");
        if (!aiConfig.Enabled || !aiConfig.Features.TaskGuidance || !agentConfig.Enabled)
            return StatusCode(503, new { message = "Task guidance is disabled in AI Control Panel." });

        var reservation = await _quota.TryReserveAsync(
            companyId.Value, userId.Value, "task_guidance", "ai.task_guidance",
            reserveTokens: Math.Max(500, agentConfig.MaxTokens), cancellationToken: HttpContext.RequestAborted);
        if (reservation.Status != AiQuotaReservationStatus.Reserved || !reservation.ReservationId.HasValue)
        {
            var err = AgentServiceSecurity.MapReservationDenied(reservation);
            return StatusCode(err.StatusCode, err.Body);
        }

        var endpointUrl = AgentServiceSecurity.ResolveFullEndpointUrl(_configuration, "task_guidance");
        var http = _httpClientFactory.CreateClient("AgentClient");
        http.Timeout = TimeSpan.FromSeconds(60);
        if (!AgentServiceSecurity.TryConfigure(http, _configuration, endpointUrl))
        {
            await _quota.ReleaseAsync(reservation.ReservationId.Value, companyId.Value, userId.Value, "task_guidance",
                agentConfig.Provider, agentConfig.Model, 0, "service_key_missing");
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Private AI agent authentication is not configured." });
        }

        object BuildRecommendationPayload(string? apiKeyOverride) => new
        {
            task_name = request.TaskName ?? "",
            description = request.Description ?? "",
            subtasks = request.Subtasks ?? [],
            definition_of_done = request.DefinitionOfDone ?? request.Description ?? "",
            due_date = request.DueDate ?? "",
            dependencies = request.Dependencies ?? [],
            industry = request.ProjectName ?? "General",
            user_role = GetCurrentRole() ?? "Supervisor",
            completion_percentage = request.CompletionPercentage ?? 0,
            agent_config = new
            {
                provider = agentConfig.Provider,
                provider_base_url = agentConfig.ProviderBaseUrl,
                model = agentConfig.Model,
                api_key = apiKeyOverride ?? agentConfig.ApiKey,
                temperature = agentConfig.Temperature,
                max_tokens = agentConfig.MaxTokens
            }
        };

        var sw = Stopwatch.StartNew();
        try
        {
            var (response, usedKey, elapsedMs) = await AgentServiceSecurity.PostWithKeyFailoverAsync(
                http,
                endpointUrl,
                agentConfig,
                BuildRecommendationPayload,
                (failedKey, attemptMs, errCode) => _quota.RecordKeyFailoverAttemptAsync(
                    companyId.Value, userId.Value, "task_guidance",
                    agentConfig.Provider, agentConfig.Model, attemptMs, errCode,
                    failedKey.KeyId, failedKey.Label, failedKey.MaskedHint),
                HttpContext.RequestAborted);
            sw.Stop();
            using (response)
            {
                if (!response.IsSuccessStatusCode)
                {
                    var rawError = await response.Content.ReadAsStringAsync();
                    await _quota.ReleaseAsync(reservation.ReservationId.Value, companyId.Value, userId.Value, "task_guidance",
                        agentConfig.Provider, agentConfig.Model, elapsedMs, $"http_{(int)response.StatusCode}",
                        usedKey.KeyId, usedKey.Label, usedKey.MaskedHint);
                    return StatusCode(502, new
                    {
                        message = AgentServiceSecurity.ExtractUpstreamErrorMessage(rawError, "AI guidance agent returned an error.")
                    });
                }

                var result = await response.Content.ReadFromJsonAsync<JsonElement>();
                var (inTok, outTok, totalTok) = AgentServiceSecurity.ExtractTokenUsage(result);
                await _quota.SettleAsync(
                    reservation.ReservationId.Value, companyId.Value, userId.Value, "task_guidance",
                    agentConfig.Provider, agentConfig.Model, inTok, outTok, totalTok, elapsedMs,
                    usedKey.KeyId, usedKey.Label, usedKey.MaskedHint);

                if (result.ValueKind is not JsonValueKind.Undefined and not JsonValueKind.Null)
                {
                    _db.AIActionsLogs.Add(new AIActionsLog
                    {
                        ActionType = 1,
                        UserId = userId.Value,
                        InputData = AgentServiceSecurity.RedactSensitiveFields(BuildRecommendationPayload(usedKey.ApiKey)),
                        OutputData = JsonSerializer.Serialize(result),
                        ModelVersion = agentConfig.Model,
                        Timestamp = DateTime.UtcNow
                    });
                    await _db.SaveChangesAsync();
                }

                return Ok(result);
            }
        }
        catch
        {
            sw.Stop();
            var attemptedKey = agentConfig.GetOrderedCandidateKeys().FirstOrDefault();
            await _quota.ReleaseAsync(reservation.ReservationId.Value, companyId.Value, userId.Value, "task_guidance",
                agentConfig.Provider, agentConfig.Model, (int)sw.ElapsedMilliseconds, "transport_failure",
                attemptedKey?.KeyId, attemptedKey?.Label, attemptedKey?.MaskedHint);
            return StatusCode(502, new { message = "Failed to reach AI guidance agent." });
        }
    }

    [HttpPost("{id:int}/progress/ai-analyze")]
    [RequiresTenantFeature("ai.progress_analysis")]
    public async Task<IActionResult> AnalyzeProgress(int id, [FromBody] AnalyzeProgressRequest? request)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();
        if (await _taskService.GetByIdAsync(id, userId.Value) == null) return NotFound();
        var task = await _db.Tasks
            .Include(t => t.TaskProgresses)
            .FirstOrDefaultAsync(t => t.TaskId == id);
        if (task == null) return NotFound();

        var aiConfig = await AIConfigurationStore.LoadAsync(_db, companyId.Value, _configuration);
        var agentConfig = aiConfig.GetAgent("progress_tracking");
        if (!aiConfig.Enabled || !aiConfig.Features.RiskDetection || !agentConfig.Enabled)
            return StatusCode(503, new { message = "Progress tracking is disabled in AI Control Panel." });

        var reservation = await _quota.TryReserveAsync(
            companyId.Value, userId.Value, "progress_tracking", "ai.progress_analysis",
            reserveTokens: Math.Max(500, agentConfig.MaxTokens), cancellationToken: HttpContext.RequestAborted);
        if (reservation.Status != AiQuotaReservationStatus.Reserved || !reservation.ReservationId.HasValue)
        {
            var err = AgentServiceSecurity.MapReservationDenied(reservation);
            return StatusCode(err.StatusCode, err.Body);
        }

        var progressUpdates = task.TaskProgresses
            .OrderBy(p => p.SubmittedAt)
            .Select(p => (object)new
            {
                submitted_at = p.SubmittedAt.ToString("o"),
                completion_percentage = p.CompletionPercentage,
                notes = p.Notes ?? "",
                blockers = p.Blockers ?? ""
            }).ToList();

        if (request != null && (request.CompletionPercentage.HasValue || !string.IsNullOrWhiteSpace(request.Notes) || !string.IsNullOrWhiteSpace(request.Blockers)))
        {
            progressUpdates.Add(new
            {
                submitted_at = DateTime.UtcNow.ToString("o"),
                completion_percentage = request.CompletionPercentage ?? task.CompletionPercentage,
                notes = request.Notes ?? "",
                blockers = request.Blockers ?? ""
            });
        }

        var recentBlockers = task.TaskProgresses
            .OrderByDescending(p => p.SubmittedAt)
            .Where(p => !string.IsNullOrWhiteSpace(p.Blockers))
            .Take(3)
            .Select(p => p.Blockers!)
            .ToList();

        if (!string.IsNullOrWhiteSpace(request?.Blockers))
            recentBlockers.Insert(0, request.Blockers.Trim());

        var evalHistory = await _db.Evaluations
            .AsNoTracking()
            .Where(e => e.EvaluatedUserId == task.AssignedTo)
            .OrderByDescending(e => e.CreatedAt)
            .Take(10)
            .Select(e => new
            {
                evaluation_date = e.CreatedAt.ToString("yyyy-MM-dd"),
                overall_score = e.OverallScore,
                quality_score = e.QualityScore,
                timeliness_score = e.TimelinessScore,
                risk_level = e.RiskLevel
            })
            .ToListAsync();

        object BuildProgressPayload(string? apiKeyOverride) => new
        {
            task_id = task.TaskId.ToString(),
            task_title = task.TaskName ?? "",
            task_description = task.Description ?? "",
            current_completion_percentage = request?.CompletionPercentage ?? task.CompletionPercentage,
            start_date = task.StartDate.ToString("yyyy-MM-dd"),
            due_date = task.DueDate.ToString("yyyy-MM-dd"),
            progress_updates = progressUpdates,
            current_blockers = recentBlockers,
            user_performance_history = evalHistory,
            agent_config = new
            {
                provider = agentConfig.Provider,
                provider_base_url = agentConfig.ProviderBaseUrl,
                model = agentConfig.Model,
                api_key = apiKeyOverride ?? agentConfig.ApiKey,
                temperature = agentConfig.Temperature,
                max_tokens = agentConfig.MaxTokens
            }
        };

        var endpointUrl = AgentServiceSecurity.ResolveFullEndpointUrl(_configuration, "progress_tracking");
        var http = _httpClientFactory.CreateClient("AgentClient");
        http.Timeout = TimeSpan.FromSeconds(120);
        if (!AgentServiceSecurity.TryConfigure(http, _configuration, endpointUrl))
        {
            await _quota.ReleaseAsync(reservation.ReservationId.Value, companyId.Value, userId.Value, "progress_tracking",
                agentConfig.Provider, agentConfig.Model, 0, "service_key_missing");
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Private AI agent authentication is not configured." });
        }

        var sw = Stopwatch.StartNew();
        try
        {
            var (response, usedKey, elapsedMs) = await AgentServiceSecurity.PostWithKeyFailoverAsync(
                http,
                endpointUrl,
                agentConfig,
                BuildProgressPayload,
                (failedKey, attemptMs, errCode) => _quota.RecordKeyFailoverAttemptAsync(
                    companyId.Value, userId.Value, "progress_tracking",
                    agentConfig.Provider, agentConfig.Model, attemptMs, errCode,
                    failedKey.KeyId, failedKey.Label, failedKey.MaskedHint),
                HttpContext.RequestAborted);
            sw.Stop();
            using (response)
            {
                if (!response.IsSuccessStatusCode)
                {
                    var rawError = await response.Content.ReadAsStringAsync();
                    await _quota.ReleaseAsync(reservation.ReservationId.Value, companyId.Value, userId.Value, "progress_tracking",
                        agentConfig.Provider, agentConfig.Model, elapsedMs, $"http_{(int)response.StatusCode}",
                        usedKey.KeyId, usedKey.Label, usedKey.MaskedHint);
                    return StatusCode(502, new
                    {
                        message = AgentServiceSecurity.ExtractUpstreamErrorMessage(rawError, "AI progress agent returned an error.")
                    });
                }

                var result = await response.Content.ReadFromJsonAsync<JsonElement>();
                var (inTok, outTok, totalTok) = AgentServiceSecurity.ExtractTokenUsage(result);
                await _quota.SettleAsync(
                    reservation.ReservationId.Value, companyId.Value, userId.Value, "progress_tracking",
                    agentConfig.Provider, agentConfig.Model, inTok, outTok, totalTok, elapsedMs,
                    usedKey.KeyId, usedKey.Label, usedKey.MaskedHint);

                if (result.ValueKind is not JsonValueKind.Undefined and not JsonValueKind.Null)
                {
                    _db.AIActionsLogs.Add(new AIActionsLog
                    {
                        ActionType = 2,
                        TaskId = id,
                        UserId = userId.Value,
                        InputData = AgentServiceSecurity.RedactSensitiveFields(BuildProgressPayload(usedKey.ApiKey)),
                        OutputData = JsonSerializer.Serialize(result),
                        ModelVersion = agentConfig.Model,
                        Timestamp = DateTime.UtcNow
                    });
                    await _db.SaveChangesAsync();
                    await AuditLogWriter.WriteAsync(_db, HttpContext, userId, action: "GENERATE",
                        resourceType: "Task_Progress_AI", resourceId: id, after: result);
                }

                return Ok(result);
            }
        }
        catch
        {
            sw.Stop();
            var attemptedKey = agentConfig.GetOrderedCandidateKeys().FirstOrDefault();
            await _quota.ReleaseAsync(reservation.ReservationId.Value, companyId.Value, userId.Value, "progress_tracking",
                agentConfig.Provider, agentConfig.Model, (int)sw.ElapsedMilliseconds, "transport_failure",
                attemptedKey?.KeyId, attemptedKey?.Label, attemptedKey?.MaskedHint);
            return StatusCode(502, new { message = "Failed to reach AI progress agent." });
        }
    }

    [HttpGet("{id:int}/progress/ai-analysis")]
    public async Task<IActionResult> GetLatestProgressAnalysis(int id)
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();
        if (await _taskService.GetByIdAsync(id, userId.Value) == null) return NotFound();

        var latest = await _db.AIActionsLogs
            .Where(a => a.ActionType == 2 && a.TaskId == id)
            .OrderByDescending(a => a.Timestamp)
            .Select(a => a.OutputData)
            .FirstOrDefaultAsync();

        return Ok(ParseOutput(latest) ?? new { });
    }

    private static object? ParseOutput(string? outputData)
    {
        if (string.IsNullOrWhiteSpace(outputData)) return null;
        try { return JsonSerializer.Deserialize<object>(outputData); }
        catch { return outputData; }
    }
}

public record TaskRecommendationRequest(
    string? TaskName,
    string? Description,
    string? DueDate,
    string? DefinitionOfDone,
    string? ProjectName,
    List<object>? Subtasks,
    List<string>? Dependencies,
    int? CompletionPercentage);

public record AnalyzeProgressRequest(
    int? CompletionPercentage,
    string? Notes,
    string? Blockers);

public sealed record TaskBreakdownPhaseDto(
    string? Task,
    string? Priority,
    List<string>? Subtasks);

public sealed record TaskSuccessCriteriaDto(
    [property: JsonPropertyName("deliverables")] List<string>? Deliverables,
    [property: JsonPropertyName("quality_indicators")] List<string>? QualityIndicators,
    [property: JsonPropertyName("completion_checklist")] List<string>? CompletionChecklist);

public sealed record UpdateTaskGuidanceRequest(
    [property: JsonPropertyName("guidance_text")] string? GuidanceText,
    [property: JsonPropertyName("estimated_time")] string? EstimatedTime,
    [property: JsonPropertyName("definition_of_done")] string? DefinitionOfDone,
    [property: JsonPropertyName("suggested_subtasks")] List<string>? SuggestedSubtasks,
    [property: JsonPropertyName("task_breakdown")] List<TaskBreakdownPhaseDto>? TaskBreakdown,
    [property: JsonPropertyName("risk_factors")] List<string>? RiskFactors,
    [property: JsonPropertyName("resources")] List<string>? Resources,
    [property: JsonPropertyName("success_criteria")] TaskSuccessCriteriaDto? SuccessCriteria);

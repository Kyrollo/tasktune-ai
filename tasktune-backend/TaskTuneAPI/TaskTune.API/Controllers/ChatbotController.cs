using System.Diagnostics;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.API.Support;
using TaskTune.API.Support.Knowledge;
using TaskTune.API.Support.Security;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/chatbot")]
[Authorize]
public class ChatbotController : BaseApiController
{
    private readonly TaskTuneDbContext _db;
    private readonly IConfiguration _configuration;
    private readonly TenantAiQuotaReservationService _quota;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly KnowledgeAccessService? _knowledgeAccess;
    private readonly KnowledgeVectorStore? _knowledgeVectors;
    private readonly IWebHostEnvironment? _hostEnvironment;
    private readonly TenantAiConcurrencyGate? _concurrencyGate;
    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    public ChatbotController(
        TaskTuneDbContext db,
        IConfiguration configuration,
        TenantAiQuotaReservationService quota,
        IHttpClientFactory httpClientFactory,
        KnowledgeAccessService? knowledgeAccess = null,
        KnowledgeVectorStore? knowledgeVectors = null,
        IWebHostEnvironment? hostEnvironment = null,
        TenantAiConcurrencyGate? concurrencyGate = null)
    {
        _db = db;
        _configuration = configuration;
        _quota = quota;
        _httpClientFactory = httpClientFactory;
        _knowledgeAccess = knowledgeAccess;
        _knowledgeVectors = knowledgeVectors;
        _hostEnvironment = hostEnvironment;
        _concurrencyGate = concurrencyGate;
    }

    [HttpGet("threads")]
    public async Task<IActionResult> GetThreads()
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();

        var threads = await _db.ChatThreads
            .Where(t => t.UserId == userId.Value)
            .OrderByDescending(t => t.UpdatedAt)
            .Select(t => new
            {
                t.ThreadId,
                t.Title,
                t.RelatedTaskId,
                t.RelatedProjectId,
                t.Status,
                t.CreatedAt,
                t.UpdatedAt,
                LastMessage = t.ChatMessages
                    .Where(m => !m.IsDeleted)
                    .OrderByDescending(m => m.SentAt)
                    .Select(m => m.Content)
                    .FirstOrDefault()
            })
            .ToListAsync();

        return Ok(new
        {
            items = threads.Select(t => new
            {
                t.ThreadId,
                id = t.ThreadId,
                t.Title,
                t.RelatedTaskId,
                t.RelatedProjectId,
                t.Status,
                t.CreatedAt,
                t.UpdatedAt,
                t.LastMessage
            })
        });
    }

    [HttpPost("threads")]
    [RequiresTenantFeature("ai.chat")]
    public async Task<IActionResult> CreateThread([FromBody] CreateChatThreadRequest? request)
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();

        if (request?.Title?.Length > 100)
            return BadRequest(new { message = "Thread title cannot exceed 100 characters." });
        if (request?.RelatedTaskId is int relatedTaskId &&
            !await _db.Tasks.AnyAsync(t => t.TaskId == relatedTaskId))
            return NotFound(new { message = "The selected task was not found in your company." });
        if (request?.RelatedProjectId is int relatedProjectId &&
            !await _db.Projects.AnyAsync(p => p.ProjectId == relatedProjectId))
            return NotFound(new { message = "The selected project was not found in your company." });
        if (request?.RelatedTaskId is int taskIdForProject &&
            request.RelatedProjectId is int projectIdForTask &&
            !await _db.Tasks.AnyAsync(t => t.TaskId == taskIdForProject && t.ProjectId == projectIdForTask))
            return BadRequest(new { message = "The related task must belong to the selected project." });

        var thread = new ChatThread
        {
            UserId = userId.Value,
            RelatedTaskId = request?.RelatedTaskId,
            RelatedProjectId = request?.RelatedProjectId,
            Title = string.IsNullOrWhiteSpace(request?.Title) ? "New Chat" : request!.Title.Trim(),
            Status = 1,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };

        _db.ChatThreads.Add(thread);
        await _db.SaveChangesAsync();

        return StatusCode(201, new
        {
            thread.ThreadId,
            id = thread.ThreadId,
            thread.Title,
            thread.RelatedTaskId,
            thread.RelatedProjectId,
            thread.CreatedAt,
            thread.UpdatedAt
        });
    }

    [HttpGet("threads/{threadId:int}")]
    public async Task<IActionResult> GetThread(int threadId)
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();

        var thread = await _db.ChatThreads
            .Include(t => t.ChatMessages.Where(m => !m.IsDeleted).OrderBy(m => m.SentAt))
            .FirstOrDefaultAsync(t => t.ThreadId == threadId && t.UserId == userId.Value);

        if (thread == null) return NotFound();

        return Ok(new
        {
            thread.ThreadId,
            id = thread.ThreadId,
            thread.Title,
            thread.RelatedTaskId,
            thread.RelatedProjectId,
            thread.CreatedAt,
            thread.UpdatedAt,
            messages = thread.ChatMessages
                .Where(m => !m.IsDeleted)
                .OrderBy(m => m.SentAt)
                .Select(m => new
                {
                    m.MessageId,
                    id = m.MessageId,
                    role = m.Role == 0 ? "user" : "assistant",
                    content = m.Content,
                    m.SentAt
                })
        });
    }

    [HttpPost("threads/{threadId:int}/messages")]
    [RequiresTenantFeature("ai.chat")]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> SendMessage(int threadId, [FromBody] SendChatMessageRequest request)
    {
        var userId = GetCurrentUserId();
        if (userId == null) return Unauthorized();
        if (string.IsNullOrWhiteSpace(request.Content) || request.Content.Length > 8000)
            return BadRequest(new { message = "Message content must be between 1 and 8000 characters." });

        var thread = await _db.ChatThreads.FirstOrDefaultAsync(t => t.ThreadId == threadId && t.UserId == userId.Value);
        if (thread == null) return NotFound();

        var user = await _db.Users
            .Include(u => u.Department)
            .Include(u => u.Position)
            .FirstOrDefaultAsync(u => u.UserId == userId.Value);
        if (user == null) return Unauthorized();

        var userMessage = new ChatMessage
        {
            ThreadId = threadId,
            Role = 0,
            Content = request.Content.Trim(),
            ModelVersion = "tasktune_ai_assistant",
            SentAt = DateTime.UtcNow
        };
        _db.ChatMessages.Add(userMessage);

        if (thread.Title == "New Chat")
        {
            thread.Title = BuildThreadTitle(request.Content);
        }

        var execution = await BuildAssistantReplyAsync(user, thread, request.Content.Trim(), request.CollectionIds);
        if (execution.ErrorResult != null)
            return execution.ErrorResult;

        var assistantMessage = new ChatMessage
        {
            ThreadId = threadId,
            Role = 1,
            Content = execution.Reply,
            ModelVersion = execution.ModelVersion,
            SentAt = DateTime.UtcNow
        };
        _db.ChatMessages.Add(assistantMessage);

        thread.UpdatedAt = DateTime.UtcNow;

        _db.AIActionsLogs.Add(new AIActionsLog
        {
            ActionType = 4,
            UserId = user.UserId,
            TaskId = thread.RelatedTaskId,
            InputData = JsonSerializer.Serialize(new
            {
                message = request.Content.Trim(),
                threadId = thread.ThreadId,
                scopeOnly = true
            }, JsonOptions),
            OutputData = execution.Reply,
            ModelVersion = execution.ModelVersion,
            Timestamp = DateTime.UtcNow
        });

        await _db.SaveChangesAsync();

        var citations = execution.Citations
            .Select(c => new
            {
                collectionId = c.CollectionId,
                collectionName = c.CollectionName,
                documentId = c.DocumentId,
                fileName = c.FileName,
                pageLabel = c.PageLabel,
                snippet = c.Content.Length > 200 ? c.Content[..197] + "..." : c.Content,
                score = c.Score
            })
            .ToList();

        return Ok(new
        {
            threadId = thread.ThreadId,
            threadTitle = thread.Title,
            citations,
            userMessage = new { id = userMessage.MessageId, role = "user", content = userMessage.Content, sentAt = userMessage.SentAt },
            assistantMessage = new { id = assistantMessage.MessageId, role = "assistant", content = assistantMessage.Content, sentAt = assistantMessage.SentAt, citations }
        });
    }

    private async Task<ChatExecutionResult> BuildAssistantReplyAsync(
        User user,
        ChatThread thread,
        string message,
        List<int>? requestedCollectionIds)
    {
        var config = await AIConfigurationStore.LoadAsync(_db, user.CompanyId, _configuration);
        var agentConfig = config.GetAgent("chat_assistant");
        if (!config.Enabled || !config.Features.ChatAssistant || !agentConfig.Enabled)
        {
            return new ChatExecutionResult
            {
                ErrorResult = StatusCode(503, new { message = "AI chat assistant is disabled in AI Control Panel." })
            };
        }

        var reservation = await _quota.TryReserveAsync(
            user.CompanyId,
            user.UserId,
            "chat_assistant",
            "ai.chat",
            reserveTokens: Math.Max(500, agentConfig.MaxTokens),
            cancellationToken: HttpContext.RequestAborted);
        if (reservation.Status != AiQuotaReservationStatus.Reserved || !reservation.ReservationId.HasValue)
        {
            var err = AgentServiceSecurity.MapReservationDenied(reservation);
            return new ChatExecutionResult { ErrorResult = StatusCode(err.StatusCode, err.Body) };
        }

        var scope = await BuildScopeAsync(user, thread, message, requestedCollectionIds);
        var endpointUrl = AgentServiceSecurity.ResolveFullEndpointUrl(_configuration, "chat_assistant");
        var http = _httpClientFactory.CreateClient("AgentClient");
        http.Timeout = TimeSpan.FromSeconds(90);
        if (!AgentServiceSecurity.TryConfigure(http, _configuration, endpointUrl))
        {
            await _quota.ReleaseAsync(reservation.ReservationId.Value, user.CompanyId, user.UserId, "chat_assistant",
                agentConfig.Provider, agentConfig.Model, 0, "service_key_missing");
            return new ChatExecutionResult
            {
                ErrorResult = StatusCode(StatusCodes.Status503ServiceUnavailable,
                    new { message = "Private AI agent authentication is not configured." })
            };
        }

        using var gateLease = _concurrencyGate != null
            ? await _concurrencyGate.TryAcquireAsync(user.CompanyId, TimeSpan.FromSeconds(5), HttpContext.RequestAborted)
            : null;
        if (_concurrencyGate != null && gateLease == null)
        {
            await _quota.ReleaseAsync(reservation.ReservationId.Value, user.CompanyId, user.UserId, "chat_assistant",
                agentConfig.Provider, agentConfig.Model, 0, "tenant_concurrency_bulkhead");
            return new ChatExecutionResult
            {
                ErrorResult = StatusCode(StatusCodes.Status429TooManyRequests,
                    new { message = "Too many concurrent AI requests for your workspace. Retry shortly." })
            };
        }

        var sw = Stopwatch.StartNew();
        try
        {
            var (response, usedKey, elapsedMs) = await AgentServiceSecurity.PostWithKeyFailoverAsync(
                http,
                endpointUrl,
                agentConfig,
                key => BuildAgentPayload(user, thread, message, scope, agentConfig, key),
                (failedKey, attemptMs, errCode) => _quota.RecordKeyFailoverAttemptAsync(
                    user.CompanyId, user.UserId, "chat_assistant",
                    agentConfig.Provider, agentConfig.Model, attemptMs, errCode,
                    failedKey.KeyId, failedKey.Label, failedKey.MaskedHint),
                HttpContext.RequestAborted);
            sw.Stop();
            using (response)
            {
                if (!response.IsSuccessStatusCode)
                {
                    var rawError = await response.Content.ReadAsStringAsync();
                    await _quota.ReleaseAsync(reservation.ReservationId.Value, user.CompanyId, user.UserId, "chat_assistant",
                        agentConfig.Provider, agentConfig.Model, elapsedMs, $"http_{(int)response.StatusCode}",
                        usedKey.KeyId, usedKey.Label, usedKey.MaskedHint);
                    return new ChatExecutionResult
                    {
                        ErrorResult = StatusCode(502, new
                        {
                            message = AgentServiceSecurity.ExtractUpstreamErrorMessage(rawError, "AI chat service returned an upstream error.")
                        })
                    };
                }

                var directReply = await response.Content.ReadFromJsonAsync<ChatbotAgentResponse>();
                if (string.IsNullOrWhiteSpace(directReply?.Reply))
                {
                    await _quota.ReleaseAsync(reservation.ReservationId.Value, user.CompanyId, user.UserId, "chat_assistant",
                        agentConfig.Provider, agentConfig.Model, elapsedMs, "empty_reply",
                        usedKey.KeyId, usedKey.Label, usedKey.MaskedHint);
                    return new ChatExecutionResult
                    {
                        ErrorResult = StatusCode(502, new { message = "AI chat service returned an empty response." })
                    };
                }

                await _quota.SettleAsync(
                    reservation.ReservationId.Value,
                    user.CompanyId,
                    user.UserId,
                    "chat_assistant",
                    agentConfig.Provider,
                    agentConfig.Model,
                    directReply.TokenUsage?.InputTokens,
                    directReply.TokenUsage?.OutputTokens,
                    directReply.TokenUsage?.TotalTokens,
                    elapsedMs,
                    usedKey.KeyId,
                    usedKey.Label,
                    usedKey.MaskedHint);

                return new ChatExecutionResult
                {
                    Reply = directReply.Reply!,
                    ModelVersion = agentConfig.Model,
                    ReportedTokenUsage = directReply.TokenUsage?.TotalTokens,
                    Citations = scope.CompanyDocuments
                };
            }
        }
        catch
        {
            sw.Stop();
            var attemptedKey = agentConfig.GetOrderedCandidateKeys().FirstOrDefault();
            await _quota.ReleaseAsync(reservation.ReservationId.Value, user.CompanyId, user.UserId, "chat_assistant",
                agentConfig.Provider, agentConfig.Model, (int)sw.ElapsedMilliseconds, "transport_failure",
                attemptedKey?.KeyId, attemptedKey?.Label, attemptedKey?.MaskedHint);
            return new ChatExecutionResult
            {
                ErrorResult = StatusCode(502, new { message = "Failed to reach AI chat assistant service." })
            };
        }
    }

    private object BuildAgentPayload(User user, ChatThread thread, string message, ChatScope scope, AIAgentConfig agentConfig, string? apiKeyOverride = null)
    {
        var history = _db.ChatMessages
            .Where(m => m.ThreadId == thread.ThreadId && !m.IsDeleted)
            .OrderByDescending(m => m.SentAt)
            .Take(12)
            .AsEnumerable()
            .OrderBy(m => m.SentAt)
            .Select(m => new
            {
                role = m.Role == 0 ? "user" : "assistant",
                content = m.Content,
                sent_at = m.SentAt
            })
            .ToList();

        var focusedTask = thread.RelatedTaskId.HasValue
            ? scope.Tasks.FirstOrDefault(t => t.TaskId == thread.RelatedTaskId.Value)
            : null;

        var focusedProject = thread.RelatedProjectId.HasValue
            ? scope.Projects.FirstOrDefault(p => p.ProjectId == thread.RelatedProjectId.Value)
            : null;

        return new
        {
            message,
            current_date = DateTime.UtcNow.ToString("yyyy-MM-dd"),
            user = new
            {
                id = user.UserId,
                name = user.FullName ?? (user.FirstName + " " + user.LastName),
                email = user.Email,
                role = GetRoleName(user.Role),
                department = user.Department != null ? user.Department.DepartmentName : "Unassigned",
                position = user.Position != null ? user.Position.PositionTitle : "N/A"
            },
            thread = new
            {
                id = thread.ThreadId,
                title = thread.Title,
                related_task_id = thread.RelatedTaskId,
                related_project_id = thread.RelatedProjectId
            },
            history,
            scope,
            focus = new
            {
                task = focusedTask,
                project = focusedProject
            },
            available_data = new
            {
                task_count = scope.Tasks.Count,
                project_count = scope.Projects.Count,
                employee_count = scope.EmployeeDirectory.Count,
                evaluation_count = scope.Evaluations.Count,
                report_count = scope.Reports.Count,
                notification_count = scope.Notifications.Count,
                company_document_count = scope.CompanyDocuments.Count
            },
            sql_context = (object?)null,
            scope_only = true,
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
    }

    private static string BuildFallbackReply(User user, ChatThread thread, string message, ChatScope scope)
    {
        var lower = message.ToLowerInvariant();

        if (lower.Contains("hello") || lower.Contains("hi") || lower.Contains("hey"))
        {
            return $"Hello {user.FirstName}, I can answer using the data available to your {GetRoleName(user.Role)} access level. Ask about tasks, projects, reports, employees, evaluations, or notifications inside your scope.";
        }

        if (thread.RelatedTaskId.HasValue && (lower.Contains("this task") || lower.Contains("task status") || lower.Contains("help")))
        {
            var relatedTask = scope.Tasks.FirstOrDefault(t => t.TaskId == thread.RelatedTaskId.Value);
            if (relatedTask != null)
            {
                return $"Task: {relatedTask.TaskName}\nStatus: {relatedTask.StatusName}\nProgress: {relatedTask.CompletionPercentage}%\nDue: {relatedTask.DueDate:yyyy-MM-dd}\nProject: {relatedTask.ProjectName}";
            }
        }

        if (lower.Contains("task"))
        {
            if (GetRoleName(user.Role) == "HR")
            {
                return "Your HR access does not include individual task details. I can still help with employee, department, evaluation, and report information.";
            }

            var matchedTask = scope.Tasks.FirstOrDefault(t => lower.Contains(t.TaskName.ToLowerInvariant()));
            if (matchedTask != null)
            {
                return $"Task: {matchedTask.TaskName}\nStatus: {matchedTask.StatusName}\nProgress: {matchedTask.CompletionPercentage}%\nAssigned to: {matchedTask.AssignedToName}\nProject: {matchedTask.ProjectName}\nDue: {matchedTask.DueDate:yyyy-MM-dd}";
            }
        }

        if (lower.Contains("report") && scope.Reports.Any())
        {
            var recent = scope.Reports.Take(5).Select(r => $"{r.Title} ({r.GeneratedAt:yyyy-MM-dd})");
            return $"Recent reports in your scope:\n- {string.Join("\n- ", recent)}";
        }

        return $"I can answer from the data your {GetRoleName(user.Role)} role can access. Try asking about tasks, evaluations, notifications, employees, projects, or recent reports.";
    }

    private async Task<ChatScope> BuildScopeAsync(
        User user,
        ChatThread thread,
        string message,
        List<int>? requestedCollectionIds)
    {
        var companyId = user.CompanyId;

        var taskQuery = _db.Tasks
            .Include(t => t.Project)
            .Include(t => t.AssignedToNavigation)
            .AsQueryable();

        var projectQuery = _db.Projects
            .Include(p => p.Manager)
            .Include(p => p.Tasks)
            .Where(p => p.CompanyId == companyId)
            .AsQueryable();

        var userQuery = _db.Users
            .Include(u => u.Department)
            .Include(u => u.Position)
            .Where(u => u.CompanyId == companyId && u.IsActive)
            .AsQueryable();

        var evaluationQuery = _db.Evaluations
            .Include(e => e.EvaluatedUser)
                .ThenInclude(u => u.Department)
            .Where(e => e.EvaluatedUser.CompanyId == companyId)
            .AsQueryable();

        var notificationQuery = _db.Notifications
            .Include(n => n.RelatedTask)
            .Where(n => n.UserId == user.UserId)
            .AsQueryable();

        if (user.Role == 0)
        {
            taskQuery = taskQuery.Where(t => t.AssignedTo == user.UserId || t.CreatedBy == user.UserId);
            projectQuery = projectQuery.Where(p => p.ManagerId == user.UserId ||
                p.Tasks.Any(t => t.AssignedTo == user.UserId || t.CreatedBy == user.UserId));
            userQuery = userQuery.Where(u => u.UserId == user.UserId);
            evaluationQuery = evaluationQuery.Where(e => e.EvaluatedUserId == user.UserId);
        }
        else if (user.Role is 1 or 2)
        {
            taskQuery = user.DepartmentId.HasValue
                ? taskQuery.Where(t => t.Project.ManagerId == user.UserId ||
                    t.CreatedBy == user.UserId || t.AssignedTo == user.UserId ||
                    t.AssignedToNavigation.DepartmentId == user.DepartmentId.Value)
                : taskQuery.Where(t => t.Project.ManagerId == user.UserId ||
                    t.CreatedBy == user.UserId || t.AssignedTo == user.UserId);

            projectQuery = user.DepartmentId.HasValue
                ? projectQuery.Where(p => p.ManagerId == user.UserId ||
                    p.Tasks.Any(t => t.CreatedBy == user.UserId || t.AssignedTo == user.UserId ||
                        t.AssignedToNavigation.DepartmentId == user.DepartmentId.Value))
                : projectQuery.Where(p => p.ManagerId == user.UserId ||
                    p.Tasks.Any(t => t.CreatedBy == user.UserId || t.AssignedTo == user.UserId));

            userQuery = user.DepartmentId.HasValue
                ? userQuery.Where(u => u.DepartmentId == user.DepartmentId.Value)
                : userQuery.Where(u => u.UserId == user.UserId);

            evaluationQuery = user.DepartmentId.HasValue
                ? evaluationQuery.Where(e => e.EvaluatedUser.DepartmentId == user.DepartmentId.Value)
                : evaluationQuery.Where(e => e.EvaluatedUserId == user.UserId);
        }
        else if (user.Role == 3)
        {
            taskQuery = taskQuery.Where(t => false);
            projectQuery = projectQuery.Where(p => false);
        }

        var tasks = await taskQuery
            .OrderByDescending(t => t.UpdatedAt)
            .Take(100)
            .Select(t => new TaskScopeItem(
                t.TaskId,
                t.TaskName,
                t.Project.ProjectName,
                t.AssignedToNavigation.FullName ?? (t.AssignedToNavigation.FirstName + " " + t.AssignedToNavigation.LastName),
                t.Status,
                GetTaskStatusName(t.Status),
                t.CompletionPercentage,
                t.DueDate))
            .ToListAsync();

        var projects = await projectQuery
            .OrderByDescending(p => p.UpdatedAt)
            .Take(50)
            .Select(p => new ProjectScopeItem(
                p.ProjectId,
                p.ProjectName,
                GetProjectStatusName(p.Status),
                p.Manager != null ? (p.Manager.FullName ?? (p.Manager.FirstName + " " + p.Manager.LastName)) : "Unknown",
                p.Tasks.Count,
                p.Tasks.Count(t => t.Status == 2)))
            .ToListAsync();

        var employees = await userQuery
            .OrderBy(u => u.FirstName)
            .ThenBy(u => u.LastName)
            .Take(100)
            .Select(u => new EmployeeScopeItem(
                u.UserId,
                u.FullName ?? (u.FirstName + " " + u.LastName),
                GetRoleName(u.Role),
                u.Department != null ? u.Department.DepartmentName : "Unassigned",
                u.Position != null ? u.Position.PositionTitle : "N/A"))
            .ToListAsync();

        var evaluations = await evaluationQuery
            .OrderByDescending(e => e.CreatedAt)
            .Take(100)
            .Select(e => new EvaluationScopeItem(
                e.EvaluatedUser.FullName ?? (e.EvaluatedUser.FirstName + " " + e.EvaluatedUser.LastName),
                (double)e.OverallScore,
                e.CreatedAt))
            .ToListAsync();

        var reportsQuery = _db.Reports.Where(r => r.CompanyId == companyId);
        if (user.Role == 0)
            reportsQuery = reportsQuery.Where(_ => false);
        else if (user.Role is 1 or 2)
            reportsQuery = reportsQuery.Where(r => r.GeneratedBy == user.UserId);

        var reports = await reportsQuery
            .OrderByDescending(r => r.GeneratedAt)
            .Take(10)
            .Select(r => new ReportScopeItem(
                r.ReportId,
                r.MetadataJson,
                r.GeneratedAt))
            .ToListAsync();

        var notifications = await notificationQuery
            .OrderByDescending(n => n.SentAt)
            .Take(50)
            .Select(n => new NotificationScopeItem(
                n.NotificationId,
                n.Title,
                n.Message,
                n.RelatedTask != null ? n.RelatedTask.TaskName : null,
                n.IsRead,
                n.SentAt))
            .ToListAsync();

        var companyDocuments = new List<KnowledgeSearchHit>();
        if (_knowledgeAccess != null && _knowledgeVectors != null && !string.IsNullOrWhiteSpace(message))
        {
            var allowedCollections = await _knowledgeAccess.GetAccessibleCollectionIdsAsync(user, "Read", HttpContext.RequestAborted);
            if (requestedCollectionIds is { Count: > 0 })
            {
                allowedCollections = allowedCollections.Where(id => requestedCollectionIds.Contains(id)).ToHashSet();
            }
            if (allowedCollections.Count > 0)
            {
                var hits = await _knowledgeVectors.SearchAsync(
                    _db,
                    user.CompanyId,
                    user.UserId,
                    allowedCollections,
                    message,
                    topK: 6,
                    isDevelopment: _hostEnvironment?.IsDevelopment() ?? true,
                    cancellationToken: HttpContext.RequestAborted);
                companyDocuments.AddRange(hits);
            }
        }

        return new ChatScope(
            tasks,
            projects,
            employees,
            evaluations,
            reports.Select(r => new ChatReportItem(
                r.ReportId,
                TryGetReportTitle(r.MetadataJson) ?? $"{GetReportTypeNameFromMetadata(r.MetadataJson)} Report",
                r.GeneratedAt)).ToList(),
            notifications,
            companyDocuments);
    }

    private static string BuildThreadTitle(string content)
    {
        var clean = content.Trim();
        return clean.Length <= 48 ? clean : clean[..45] + "...";
    }

    private static string GetTaskStatusName(byte status) => status switch
    {
        1 => "In Progress",
        2 => "Completed",
        3 => "In Review",
        _ => "Not Started"
    };

    private static string GetProjectStatusName(byte status) => status switch
    {
        1 => "Active",
        2 => "Completed",
        _ => "Planning"
    };

    private static string GetRoleName(byte role) => role switch
    {
        1 => "Supervisor",
        2 => "Manager",
        3 => "HR",
        4 => "CEO",
        5 => "Admin",
        _ => "Employee"
    };

    private static string? TryGetReportTitle(string? metadataJson)
    {
        if (string.IsNullOrWhiteSpace(metadataJson)) return null;
        try
        {
            using var doc = JsonDocument.Parse(metadataJson);
            if (doc.RootElement.TryGetProperty("title", out var title))
            {
                return title.GetString();
            }
        }
        catch { }

        return null;
    }

    private static string GetReportTypeNameFromMetadata(string? metadataJson)
    {
        if (string.IsNullOrWhiteSpace(metadataJson)) return "AI";
        try
        {
            using var doc = JsonDocument.Parse(metadataJson);
            if (doc.RootElement.TryGetProperty("report_type", out var type))
            {
                return type.GetString() ?? "AI";
            }
        }
        catch { }

        return "AI";
    }
}

public class CreateChatThreadRequest
{
    public string? Title { get; set; }
    public int? RelatedTaskId { get; set; }
    public int? RelatedProjectId { get; set; }
}

public class SendChatMessageRequest
{
    public string Content { get; set; } = string.Empty;
    public List<int>? CollectionIds { get; set; }
}

public sealed class AgentTokenUsage
{
    [JsonPropertyName("input_tokens")]
    public long InputTokens { get; set; }

    [JsonPropertyName("output_tokens")]
    public long OutputTokens { get; set; }

    [JsonPropertyName("total_tokens")]
    public long TotalTokens { get; set; }
}

public class ChatbotAgentResponse
{
    public string? Reply { get; set; }
    public string? SqlQuery { get; set; }
    public string? ModeUsed { get; set; }
    [JsonPropertyName("token_usage")]
    public AgentTokenUsage? TokenUsage { get; set; }
}

public class ChatExecutionResult
{
    public string Reply { get; set; } = "";
    public IActionResult? ErrorResult { get; set; }
    public string ModelVersion { get; set; } = "tasktune_ai_assistant";
    public long? ReportedTokenUsage { get; set; }
    public List<KnowledgeSearchHit> Citations { get; set; } = new();
}

public record TaskScopeItem(int TaskId, string TaskName, string ProjectName, string AssignedToName, byte Status, string StatusName, int CompletionPercentage, DateOnly DueDate);
public record ProjectScopeItem(int ProjectId, string ProjectName, string StatusName, string ManagerName, int TaskCount, int CompletedTaskCount);
public record EmployeeScopeItem(int UserId, string FullName, string RoleName, string DepartmentName, string PositionTitle);
public record EvaluationScopeItem(string EmployeeName, double OverallScore, DateTime CreatedAt);
public record ReportScopeItem(int ReportId, string? MetadataJson, DateTime GeneratedAt);
public record ChatReportItem(int ReportId, string Title, DateTime GeneratedAt);
public record NotificationScopeItem(int NotificationId, string Title, string Message, string? RelatedTaskName, bool IsRead, DateTime SentAt);
public record ChatScope(
    List<TaskScopeItem> Tasks,
    List<ProjectScopeItem> Projects,
    List<EmployeeScopeItem> EmployeeDirectory,
    List<EvaluationScopeItem> Evaluations,
    List<ChatReportItem> Reports,
    List<NotificationScopeItem> Notifications,
    List<KnowledgeSearchHit> CompanyDocuments);

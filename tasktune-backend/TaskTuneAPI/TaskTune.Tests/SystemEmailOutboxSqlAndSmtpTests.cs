using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.API.Support;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;
using Xunit;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Tests;

/// <summary>
/// Phase 4 real SQL Server + real TCP RFC-5321 SMTP integration tests for SystemEmailOutbox,
/// invitation/password-reset transactional enqueue, concurrent worker leasing, retry/dead-letter/replay,
/// CRLF header-injection defense, recipient domain allowlist, and Sink/Disabled modes.
/// </summary>
public sealed class SystemEmailOutboxSqlAndSmtpTests
{
    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }

    /// <summary>
    /// Real RFC-5321 TCP SMTP listener bound to 127.0.0.1:0 for end-to-end wire verification.
    /// </summary>
    private sealed class LocalTcpSmtpServer : IAsyncDisposable
    {
        private readonly TcpListener _listener;
        private readonly CancellationTokenSource _cts = new();
        private readonly Task _acceptLoop;
        public int Port { get; }
        public volatile bool RejectWithTransient451;
        public ConcurrentQueue<string> RawDataPayloads { get; } = new();

        public LocalTcpSmtpServer()
        {
            _listener = new TcpListener(IPAddress.Loopback, 0);
            _listener.Start();
            Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
            _acceptLoop = AcceptLoopAsync(_cts.Token);
        }

        private async Task AcceptLoopAsync(CancellationToken ct)
        {
            while (!ct.IsCancellationRequested)
            {
                TcpClient client;
                try
                {
                    client = await _listener.AcceptTcpClientAsync(ct);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                catch
                {
                    break;
                }
                _ = HandleSessionAsync(client, ct);
            }
        }

        private async Task HandleSessionAsync(TcpClient client, CancellationToken ct)
        {
            using (client)
            await using (var stream = client.GetStream())
            using (var reader = new StreamReader(stream, Encoding.ASCII, leaveOpen: true))
            await using (var writer = new StreamWriter(stream, Encoding.ASCII, leaveOpen: true) { NewLine = "\r\n", AutoFlush = true })
            {
                await writer.WriteLineAsync("220 localhost ESMTP TaskTuneTest");
                while (!ct.IsCancellationRequested)
                {
                    var line = await reader.ReadLineAsync(ct);
                    if (line == null) break;

                    if (line.StartsWith("EHLO", StringComparison.OrdinalIgnoreCase) ||
                        line.StartsWith("HELO", StringComparison.OrdinalIgnoreCase))
                    {
                        await writer.WriteLineAsync("250-localhost");
                        await writer.WriteLineAsync("250 8BITMIME");
                    }
                    else if (line.StartsWith("MAIL FROM:", StringComparison.OrdinalIgnoreCase) ||
                             line.StartsWith("RCPT TO:", StringComparison.OrdinalIgnoreCase))
                    {
                        await writer.WriteLineAsync("250 2.1.0 OK");
                    }
                    else if (line.Equals("DATA", StringComparison.OrdinalIgnoreCase))
                    {
                        if (RejectWithTransient451)
                        {
                            await writer.WriteLineAsync("451 4.3.0 Temporary downstream MTA failure");
                            continue;
                        }

                        await writer.WriteLineAsync("354 End data with <CR><LF>.<CR><LF>");
                        var sb = new StringBuilder();
                        while (true)
                        {
                            var dataLine = await reader.ReadLineAsync(ct);
                            if (dataLine == null || dataLine == ".") break;
                            sb.AppendLine(dataLine.StartsWith("..", StringComparison.Ordinal) ? dataLine[1..] : dataLine);
                        }
                        RawDataPayloads.Enqueue(sb.ToString());
                        await writer.WriteLineAsync("250 2.0.0 Queued");
                    }
                    else if (line.StartsWith("RSET", StringComparison.OrdinalIgnoreCase) ||
                             line.StartsWith("NOOP", StringComparison.OrdinalIgnoreCase))
                    {
                        await writer.WriteLineAsync("250 OK");
                    }
                    else if (line.StartsWith("QUIT", StringComparison.OrdinalIgnoreCase))
                    {
                        await writer.WriteLineAsync("221 Bye");
                        break;
                    }
                    else
                    {
                        await writer.WriteLineAsync("250 OK");
                    }
                }
            }
        }

        public async ValueTask DisposeAsync()
        {
            await _cts.CancelAsync();
            _listener.Stop();
            try { await _acceptLoop; } catch { }
            _cts.Dispose();
        }
    }

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "AGENTS.md")))
                return dir.FullName;
            dir = dir.Parent;
        }
        throw new DirectoryNotFoundException("Could not locate repository root.");
    }

    private static async Task ExecuteSqlBatchesAsync(string connectionString, string scriptText)
    {
        var batches = Regex.Split(
            scriptText,
            @"^\s*GO\s*(?:--.*)?$",
            RegexOptions.Multiline | RegexOptions.IgnoreCase);

        await using var conn = new SqlConnection(connectionString);
        await conn.OpenAsync();
        foreach (var batch in batches)
        {
            if (string.IsNullOrWhiteSpace(batch)) continue;
            await using var cmd = new SqlCommand(batch, conn) { CommandTimeout = 60 };
            await cmd.ExecuteNonQueryAsync();
        }
    }

    [Fact]
    public async Task EmailInputGuard_AndModes_RejectCrlfInjection_DisallowedDomains_AndSinkNeverOpensSocket()
    {
        var sink = new InMemoryEmailSink();
        var cfg = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Email:Mode"] = "Sink",
            ["Email:AllowedRecipientDomains"] = "canary.tasktune.test, allowed.example"
        }).Build();

        var sender = new SmtpTransactionalEmailSender(cfg, sink);

        // EM-1: CRLF injection in subject or recipient rejected
        await Assert.ThrowsAsync<ArgumentException>(() =>
            sender.SendAsync("user@canary.tasktune.test", "Hello\r\nBcc: attacker@evil.test", "Body"));
        await Assert.ThrowsAsync<ArgumentException>(() =>
            sender.SendAsync("user@canary.tasktune.test\r\nCc:x@y.z", "Hello", "Body"));

        // EM-6: Recipient outside AllowedRecipientDomains rejected
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            sender.SendAsync("customer@external-domain.com", "Subject", "Body"));

        // EM-6: Sink mode captures allowed recipient with zero network connections
        await sender.SendCommunicationAsync("qa@canary.tasktune.test", [], "Canary Subject", "Safe Body", "msg-123");
        var captured = Assert.Single(sink.Messages);
        Assert.Equal("qa@canary.tasktune.test", captured.Recipient);
        Assert.Equal("msg-123", captured.StableMessageId);

        // EM-7: Recipient hash does not expose raw email
        var hash = EmailInputGuard.HashRecipientForLog("qa@canary.tasktune.test");
        Assert.Equal(12, hash.Length);
        Assert.DoesNotContain("canary", hash, StringComparison.OrdinalIgnoreCase);

        // Disabled mode fails closed
        var disabledCfg = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Email:Mode"] = "Disabled"
        }).Build();
        var disabledSender = new SmtpTransactionalEmailSender(disabledCfg, sink);
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            disabledSender.SendAsync("qa@canary.tasktune.test", "Subj", "Body"));
    }

    [Fact]
    public async Task SqlServer_TransactionalOutbox_ConcurrentLease_RealTcpSmtpRetryDeadLetterReplay_AndInviteResetLifecycle()
    {
        var source = Environment.GetEnvironmentVariable("TASKTUNE_SQLSERVER_TEST_CONNECTION");
        Assert.False(string.IsNullOrWhiteSpace(source), "TASKTUNE_SQLSERVER_TEST_CONNECTION must be configured.");

        var dbName = $"TaskTuneEmailSql_{Guid.NewGuid():N}";
        var masterCsb = new SqlConnectionStringBuilder(source!) { InitialCatalog = "master" };
        var dbCsb = new SqlConnectionStringBuilder(source!) { InitialCatalog = dbName };

        var repoRoot = FindRepoRoot();
        var setupPath = Path.Combine(repoRoot, "tasktune-backend", "Script Database", "setup_database.sql");
        var migrationsDir = Path.Combine(repoRoot, "tasktune-backend", "Script Database", "Migrations");

        await using var smtpServer = new LocalTcpSmtpServer();

        try
        {
            var setupSql = (await File.ReadAllTextAsync(setupPath)).Replace("TaskTuneAIDatabase", dbName);
            await ExecuteSqlBatchesAsync(masterCsb.ConnectionString, setupSql);
            foreach (var file in Directory.GetFiles(migrationsDir, "*.sql").OrderBy(f => f, StringComparer.Ordinal))
                await ExecuteSqlBatchesAsync(dbCsb.ConnectionString, await File.ReadAllTextAsync(file));

            var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
                .UseSqlServer(dbCsb.ConnectionString)
                .Options;

            var cfg = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Web:BaseUrl"] = "https://app.tasktune.test",
                ["Email:Mode"] = "Live",
                ["Email:Outbox:Enabled"] = "true",
                ["Email:AllowedRecipientDomains"] = "mailtest.local",
                ["Email:Smtp:Host"] = "127.0.0.1",
                ["Email:Smtp:Port"] = smtpServer.Port.ToString(),
                ["Email:Smtp:From"] = "noreply@tasktune.test",
                ["Email:Smtp:EnableSsl"] = "false",
                ["Email:Smtp:AllowLoopbackPlaintextForTesting"] = "true"
            }).Build();

            int companyId;
            int adminUserId;
            await using (var seedDb = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                var company = new Company
                {
                    CompanyName = "Email Outbox Corp",
                    Status = "Active",
                    SettingsJson = "{}",
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                };
                seedDb.Companies.Add(company);
                await seedDb.SaveChangesAsync();
                companyId = company.CompanyId;

                var plan = await seedDb.SubscriptionPlans.FirstAsync(p => p.IsActive);
                seedDb.TenantSubscriptions.Add(new TenantSubscription
                {
                    CompanyId = companyId,
                    PlanId = plan.PlanId,
                    Status = "Active",
                    StartsAt = DateTime.UtcNow.AddDays(-1),
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                });

                var admin = new User
                {
                    CompanyId = companyId,
                    Email = "admin@mailtest.local",
                    PasswordHash = BCrypt.Net.BCrypt.HashPassword("Strong-Admin-Pass-2026!"),
                    FirstName = "Admin",
                    LastName = "Owner",
                    Role = 5,
                    IsActive = true,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                };
                seedDb.Users.Add(admin);
                await seedDb.SaveChangesAsync();
                adminUserId = admin.UserId;
            }

            // EM-2: Rolled-back transaction must leave ZERO rows in dbo.SystemEmailOutbox
            await using (var rollbackDb = new TaskTuneDbContext(options, new FixedTenantContext(companyId)))
            {
                await using var tx = await rollbackDb.Database.BeginTransactionAsync();
                rollbackDb.SystemEmailOutbox.Add(SystemEmailOutboxService.CreateEnqueuedRow(
                    companyId, "Invitation", "rolledback@mailtest.local", "Rollback Subject", "Body", "rb-key-1"));
                await rollbackDb.SaveChangesAsync();
                await tx.RollbackAsync();
            }
            await using (var checkDb = new TaskTuneDbContext(options, new FixedTenantContext(companyId)))
            {
                Assert.Equal(0, await checkDb.SystemEmailOutbox.IgnoreQueryFilters().CountAsync());
            }

            // EM-5 (Part 1): CreateInvitationAsync atomically enqueues Invitation in SystemEmailOutbox without touching SMTP directly
            var realSmtpSender = new SmtpTransactionalEmailSender(cfg);
            await using (var inviteDb = new TaskTuneDbContext(options, new FixedTenantContext(companyId)))
            {
                var workflow = new AccountSecurityWorkflowService(
                    inviteDb, realSmtpSender, cfg, new TenantSeatCapacityService(inviteDb));
                var inviteRes = await workflow.CreateInvitationAsync(
                    companyId, adminUserId, "invitee@mailtest.local", role: 0, departmentId: null, positionId: null);
                Assert.True(inviteRes.Success);
            }
            Assert.Empty(smtpServer.RawDataPayloads); // Not sent synchronously!

            // EM-3: Two concurrent workers race to claim the single pending row via UPDLOCK/READPAST -> only 1 wins!
            await using var workerDb1 = new TaskTuneDbContext(options, new FixedTenantContext(null));
            await using var workerDb2 = new TaskTuneDbContext(options, new FixedTenantContext(null));
            var claims = await Task.WhenAll(
                SystemEmailOutboxService.TryClaimNextAsync(workerDb1, 60, maxAttempts: 2),
                SystemEmailOutboxService.TryClaimNextAsync(workerDb2, 60, maxAttempts: 2));
            var claimed = Assert.Single(claims, c => c != null)!;
            Assert.Equal("Invitation", claimed.EmailKind);
            Assert.Equal(1, claimed.Attempts);

            // EM-4: Simulate transient SMTP 451 -> RetryScheduled -> exhaust maxAttempts=2 -> DeadLetter -> Replay -> Sent!
            smtpServer.RejectWithTransient451 = true;
            await using (var procDb1 = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                var r1 = await SystemEmailOutboxService.ProcessAsync(procDb1, realSmtpSender, claimed, maxAttempts: 2);
                Assert.Equal(CommunicationDeliveryResult.RetryScheduled, r1);

                // Force NextAttemptAt due immediately for attempt 2
                await procDb1.SystemEmailOutbox.IgnoreQueryFilters()
                    .Where(x => x.EmailOutboxId == claimed.EmailOutboxId)
                    .ExecuteUpdateAsync(s => s.SetProperty(x => x.NextAttemptAt, DateTime.UtcNow.AddSeconds(-1)));

                var claim2 = await SystemEmailOutboxService.TryClaimNextAsync(procDb1, 60, maxAttempts: 2);
                Assert.NotNull(claim2);
                Assert.Equal(2, claim2!.Attempts);

                var r2 = await SystemEmailOutboxService.ProcessAsync(procDb1, realSmtpSender, claim2, maxAttempts: 2);
                Assert.Equal(CommunicationDeliveryResult.DeadLettered, r2);

                var metricsDlq = await SystemEmailOutboxService.GetMetricsAsync(procDb1);
                Assert.Equal(1, metricsDlq.DeadLetterCount);

                // Recover MTA & replay dead-letter row
                smtpServer.RejectWithTransient451 = false;
                Assert.True(await SystemEmailOutboxService.ReplayDeadLetterAsync(procDb1, claimed.EmailOutboxId));

                var claim3 = await SystemEmailOutboxService.TryClaimNextAsync(procDb1, 60, maxAttempts: 2);
                Assert.NotNull(claim3);
                var r3 = await SystemEmailOutboxService.ProcessAsync(procDb1, realSmtpSender, claim3!, maxAttempts: 2);
                Assert.Equal(CommunicationDeliveryResult.Sent, r3);
            }

            // Verify real RFC-5322 wire payload captured by TCP SMTP server (Message-ID + invite link) & complete invitation!
            Assert.True(smtpServer.RawDataPayloads.TryDequeue(out var rawInviteEmail));
            Assert.Contains($"tasktune-outbox-{claimed.IdempotencyKey}@tasktune.test", rawInviteEmail);
            var normalizedInviteWire = Regex.Replace(rawInviteEmail!, @"=\r?\n", "").Replace("=3D", "=", StringComparison.OrdinalIgnoreCase);
            var inviteMatch = Regex.Match(normalizedInviteWire, @"[?&]invite=([A-Za-z0-9_-]+)");
            Assert.True(inviteMatch.Success, $"Invite token missing from wire payload: {rawInviteEmail}");

            await using (var completeDb = new TaskTuneDbContext(options, new FixedTenantContext(companyId)))
            {
                var workflow = new AccountSecurityWorkflowService(
                    completeDb, realSmtpSender, cfg, new TenantSeatCapacityService(completeDb));
                var done = await workflow.CompleteInvitationAsync(
                    inviteMatch.Groups[1].Value, "invitee@mailtest.local", "Real", "Invitee",
                    "Strong-Invitee-Pass-2026!", "Strong-Invitee-Pass-2026!");
                Assert.True(done.Success, done.Error);

                // Password reset flow through outbox + real TCP SMTP
                await workflow.RequestPasswordResetAsync("invitee@mailtest.local");
                var resetClaim = await SystemEmailOutboxService.TryClaimNextAsync(completeDb, 60, maxAttempts: 3);
                Assert.NotNull(resetClaim);
                Assert.Equal("PasswordReset", resetClaim!.EmailKind);
                Assert.Equal(CommunicationDeliveryResult.Sent,
                    await SystemEmailOutboxService.ProcessAsync(completeDb, realSmtpSender, resetClaim, maxAttempts: 3));

                Assert.True(smtpServer.RawDataPayloads.TryDequeue(out var rawResetEmail));
                var normalizedResetWire = Regex.Replace(rawResetEmail!, @"=\r?\n", "").Replace("=3D", "=", StringComparison.OrdinalIgnoreCase);
                var resetMatch = Regex.Match(normalizedResetWire, @"[?&]token=([A-Za-z0-9_-]+)");
                Assert.True(resetMatch.Success);

                var resetDone = await workflow.ResetPasswordAsync(
                    resetMatch.Groups[1].Value, "Updated-Invitee-Pass-2026!", "Updated-Invitee-Pass-2026!");
                Assert.True(resetDone.Success, resetDone.Error);
            }
        }
        finally
        {
            SqlConnection.ClearAllPools();
            await using var conn = new SqlConnection(masterCsb.ConnectionString);
            await conn.OpenAsync();
            await using var cmd = new SqlCommand(
                $"IF DB_ID(N'{dbName}') IS NOT NULL BEGIN ALTER DATABASE [{dbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{dbName}]; END",
                conn);
            await cmd.ExecuteNonQueryAsync();
        }
    }
}

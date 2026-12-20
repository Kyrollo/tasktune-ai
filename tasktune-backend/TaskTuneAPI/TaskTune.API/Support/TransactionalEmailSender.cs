using System.Collections.Concurrent;
using System.Net;
using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Configuration;

namespace TaskTune.API.Support;

public interface ITransactionalEmailSender
{
    Task SendAsync(string recipient, string subject, string body, CancellationToken cancellationToken = default);

    Task SendCommunicationAsync(
        string recipient,
        IReadOnlyCollection<string> ccEmails,
        string subject,
        string body,
        string messageId,
        CancellationToken cancellationToken = default)
    {
        if (ccEmails.Count > 0)
            throw new NotSupportedException("This email adapter does not support CC recipients.");
        return SendAsync(recipient, subject, body, cancellationToken);
    }
}

public sealed record CapturedSinkEmail(
    string Recipient,
    IReadOnlyList<string> CcEmails,
    string Subject,
    string Body,
    string? StableMessageId,
    DateTime CapturedAtUtc);

/// <summary>
/// Thread-safe in-memory email sink for Sink mode (never opens network sockets).
/// </summary>
public sealed class InMemoryEmailSink
{
    private readonly ConcurrentQueue<CapturedSinkEmail> _messages = new();

    public IReadOnlyCollection<CapturedSinkEmail> Messages => _messages.ToArray();

    public void Record(CapturedSinkEmail email)
    {
        while (_messages.Count >= 500 && _messages.TryDequeue(out _)) { }
        _messages.Enqueue(email);
    }

    public void Clear()
    {
        while (_messages.TryDequeue(out _)) { }
    }
}

public static class EmailInputGuard
{
    public static bool ContainsHeaderInjection(string? value) =>
        !string.IsNullOrEmpty(value) && value.AsSpan().IndexOfAny('\r', '\n', '\0') >= 0;

    public static void ValidateEnvelope(
        string recipient,
        IReadOnlyCollection<string> ccEmails,
        string subject,
        IConfiguration? configuration = null)
    {
        if (string.IsNullOrWhiteSpace(recipient) || ContainsHeaderInjection(recipient))
            throw new ArgumentException("Recipient email contains invalid or header-injection characters.", nameof(recipient));

        if (!MailAddress.TryCreate(recipient.Trim(), out var parsedRecipient))
            throw new InvalidOperationException("The communication recipient address is invalid.");

        if (string.IsNullOrWhiteSpace(subject) || ContainsHeaderInjection(subject))
            throw new ArgumentException("Email subject contains invalid or header-injection characters.", nameof(subject));

        if (ccEmails.Count > 25)
            throw new InvalidOperationException("The communication CC list exceeds the 25-recipient limit.");

        foreach (var cc in ccEmails)
        {
            if (string.IsNullOrWhiteSpace(cc) || ContainsHeaderInjection(cc) || !MailAddress.TryCreate(cc.Trim(), out _))
                throw new InvalidOperationException("The communication CC list contains an invalid address.");
        }

        if (configuration != null)
        {
            EnforceAllowedRecipientDomains(parsedRecipient.Host, ccEmails, configuration);
        }
    }

    public static void EnforceAllowedRecipientDomains(
        string primaryHost,
        IReadOnlyCollection<string> ccEmails,
        IConfiguration configuration)
    {
        var rawAllowed = configuration["Email:AllowedRecipientDomains"];
        if (string.IsNullOrWhiteSpace(rawAllowed))
            return;

        var allowed = rawAllowed
            .Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(d => d.TrimStart('@').ToLowerInvariant())
            .Where(d => d.Length > 0)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        if (allowed.Count == 0)
            return;

        if (!allowed.Contains(primaryHost))
            throw new InvalidOperationException($"Recipient domain '{primaryHost}' is not permitted by Email:AllowedRecipientDomains.");

        foreach (var cc in ccEmails)
        {
            if (MailAddress.TryCreate(cc.Trim(), out var parsedCc) && !allowed.Contains(parsedCc.Host))
                throw new InvalidOperationException($"CC domain '{parsedCc.Host}' is not permitted by Email:AllowedRecipientDomains.");
        }
    }

    public static string HashRecipientForLog(string? email)
    {
        if (string.IsNullOrWhiteSpace(email))
            return "none";
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(email.Trim().ToLowerInvariant()));
        return Convert.ToHexString(bytes)[..12].ToLowerInvariant();
    }

    public static bool IsLoopbackHost(string host)
    {
        var h = host.Trim();
        if (string.Equals(h, "localhost", StringComparison.OrdinalIgnoreCase))
            return true;
        return IPAddress.TryParse(h, out var ip) && IPAddress.IsLoopback(ip);
    }
}

public sealed class SmtpTransactionalEmailSender(
    IConfiguration configuration,
    InMemoryEmailSink? sink = null) : ITransactionalEmailSender
{
    public Task SendAsync(
        string recipient,
        string subject,
        string body,
        CancellationToken cancellationToken = default) =>
        SendCoreAsync(recipient, [], subject, body, null, cancellationToken);

    public Task SendCommunicationAsync(
        string recipient,
        IReadOnlyCollection<string> ccEmails,
        string subject,
        string body,
        string messageId,
        CancellationToken cancellationToken = default) =>
        SendCoreAsync(recipient, ccEmails, subject, body, messageId, cancellationToken);

    private async Task SendCoreAsync(
        string recipient,
        IReadOnlyCollection<string> ccEmails,
        string subject,
        string body,
        string? stableMessageId,
        CancellationToken cancellationToken)
    {
        EmailInputGuard.ValidateEnvelope(recipient, ccEmails, subject, configuration);

        var mode = (configuration["Email:Mode"] ?? "Live").Trim();
        if (string.Equals(mode, "Disabled", StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Outbound email delivery is disabled (Email:Mode=Disabled).");

        if (string.Equals(mode, "Sink", StringComparison.OrdinalIgnoreCase))
        {
            sink?.Record(new CapturedSinkEmail(
                recipient.Trim(),
                ccEmails.Select(c => c.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).ToArray(),
                subject,
                body,
                stableMessageId,
                DateTime.UtcNow));
            return;
        }

        if (!string.Equals(mode, "Live", StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"Unsupported Email:Mode '{mode}'. Expected Disabled, Sink, or Live.");

        var host = configuration["Email:Smtp:Host"];
        var port = configuration.GetValue<int?>("Email:Smtp:Port") ?? 587;
        var from = configuration["Email:Smtp:From"];
        var username = configuration["Email:Smtp:Username"];
        var password = configuration["Email:Smtp:Password"];
        var enableSsl = configuration.GetValue<bool?>("Email:Smtp:EnableSsl") ?? true;
        var allowLoopbackPlaintext = configuration.GetValue<bool>("Email:Smtp:AllowLoopbackPlaintextForTesting");

        if (string.IsNullOrWhiteSpace(host) || string.IsNullOrWhiteSpace(from) ||
            EmailInputGuard.ContainsHeaderInjection(from) || !MailAddress.TryCreate(from, out _) ||
            port is < 1 or > 65535)
        {
            throw new InvalidOperationException("A valid SMTP host, port, and sender address must be configured.");
        }

        if (!enableSsl && !(allowLoopbackPlaintext && EmailInputGuard.IsLoopbackHost(host)))
        {
            throw new InvalidOperationException("TLS (Email:Smtp:EnableSsl=true) is required for all non-loopback SMTP hosts.");
        }

        using var message = new MailMessage(from, recipient.Trim(), subject, body) { IsBodyHtml = false };
        foreach (var cc in ccEmails.Select(c => c.Trim()).Distinct(StringComparer.OrdinalIgnoreCase))
            message.CC.Add(new MailAddress(cc));

        if (!string.IsNullOrWhiteSpace(stableMessageId))
        {
            if (EmailInputGuard.ContainsHeaderInjection(stableMessageId))
                throw new ArgumentException("Invalid stable message identifier.", nameof(stableMessageId));
            var senderDomain = from.Split('@').LastOrDefault();
            if (string.IsNullOrWhiteSpace(senderDomain) || senderDomain.Contains(' ')) senderDomain = "tasktune.invalid";
            message.Headers.Add("Message-ID", $"<tasktune-outbox-{stableMessageId}@{senderDomain}>");
        }

        using var client = new SmtpClient(host, port)
        {
            EnableSsl = enableSsl,
            DeliveryMethod = SmtpDeliveryMethod.Network,
            Timeout = 15000
        };
        if (!string.IsNullOrWhiteSpace(username))
            client.Credentials = new NetworkCredential(username, password ?? string.Empty);

        cancellationToken.ThrowIfCancellationRequested();
        await client.SendMailAsync(message, cancellationToken);
    }
}
